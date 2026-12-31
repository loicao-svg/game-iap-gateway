import { Router } from 'express';
import { z } from 'zod';
import { authProjectMiddleware } from '../middlewares/authProject.middleware';
import { PurchaseModel } from '../models/purchase.model';
import { secretManagerService } from '../services/secretManager.service';
import { googlePlayService } from '../services/googlePlay.service';

const router = Router();

// Client chỉ cần gửi userId, productId, purchaseToken
// packageName, type, isConsumable tự lấy từ cấu hình dự án trên server
const verifySchema = z.object({
  userId: z.string().min(1),
  productId: z.string().min(1),
  purchaseToken: z.string().min(1),
});

// Bước 1 -> 10: 1 API chung cho Game A / B / C
router.post('/verify', authProjectMiddleware, async (req, res) => {
  const project = req.project!; // Đã nhận diện qua x-api-key ở Bước 2-3

  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Dữ liệu hóa đơn không hợp lệ', details: parsed.error.flatten() });
  }

  const { userId, productId, purchaseToken } = parsed.data;

  try {
    // Bước 2 & 3: Kiểm tra cấu hình gói của dự án & kiểm tra trùng hóa đơn
    const productConfig = project.products.find((p) => p.productId === productId);
    if (!productConfig) {
      return res.status(400).json({ error: `Gói ${productId} chưa được cấu hình cho dự án ${project.projectId}` });
    }

    const existing = await PurchaseModel.findOne({
      projectId: project.projectId,
      purchaseToken,
    });
    if (existing) {
      return res.status(409).json({ error: 'Hóa đơn đã được xử lý trước đó' });
    }

    // Bước 4 & 5: Dùng secretRef gọi thẳng Secret Manager lấy Google Key (chỉ dùng trong request này)
    const credentials = await secretManagerService.getSecret(project.secretRef);

    // Bước 6, 7 & 8: Xác thực Google Play & chốt đơn nếu hợp lệ
    const result =
      productConfig.type === 'PRODUCT'
        ? await googlePlayService.verifyAndFinalizeProduct({
            credentials,
            packageName: project.packageName,
            productId,
            purchaseToken,
            isConsumable: productConfig.isConsumable,
          })
        : await googlePlayService.verifyAndFinalizeSubscription({
            credentials,
            packageName: project.packageName,
            productId,
            purchaseToken,
          });

    // Nếu chưa trả tiền / hết hạn -> Dừng ngay và báo lỗi, không chốt đơn, không cộng đồ
    if (!result.valid) {
      return res.status(400).json({
        valid: false,
        state: result.state,
        error: 'Hóa đơn chưa thanh toán hoặc đã hết hạn',
      });
    }

    // Bước 9: Lưu hóa đơn vào MongoDB gắn kèm projectId & userId
    const saved = await PurchaseModel.create({
      projectId: project.projectId,
      userId,
      packageName: project.packageName,
      productId: result.productId,
      purchaseToken,
      orderId: result.orderId,
      type: productConfig.type,
      state: result.state,
      valid: result.valid,
      acknowledged: result.acknowledged,
      consumed: result.consumed,
      expiryTime: result.expiryTime,
    });

    // Bước 10: Trả kết quả thành công về Game (biến credentials hết phạm vi hàm sẽ tự giải phóng)
    return res.status(200).json({
      valid: true,
      purchase: saved,
    });
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'Hóa đơn bị gửi trùng đồng thời' });
    }
    // Tuyệt đối không log credentials
    console.error(`[VerifyError] project=${project.projectId}`, error?.message || error);
    return res.status(502).json({ error: 'Lỗi khi xác thực với Google Play hoặc Secret Manager' });
  }
});

// Xem lịch sử nạp theo đúng projectId (tránh lộ chéo giữa các game)
router.get('/history/:userId', authProjectMiddleware, async (req, res) => {
  const project = req.project!;
  try {
    const purchases = await PurchaseModel.find({
      projectId: project.projectId,
      userId: req.params.userId,
    })
      .sort({ createdAt: -1 })
      .limit(50);

    return res.status(200).json({ total: purchases.length, purchases });
  } catch (error) {
    console.error(`[HistoryError] project=${project.projectId}`, error);
    return res.status(500).json({ error: 'Không thể lấy lịch sử giao dịch' });
  }
});

export default router;