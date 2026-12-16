import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { GooglePlayService } from '../services/googlePlay.service';
import { PurchaseModel } from '../models/purchase.model';

const verifySchema = z.discriminatedUnion('type', [
  z.object({
    userId: z.string().min(1, 'Thiếu userId của người chơi'),
    type: z.literal('PRODUCT'),
    packageName: z.string().default(env.DEFAULT_PACKAGE_NAME),
    productId: z.string().min(1),
    purchaseToken: z.string().min(1),
    isConsumable: z.boolean().default(true),
  }),
  z.object({
    userId: z.string().min(1, 'Thiếu userId của người chơi'),
    type: z.literal('SUBSCRIPTION'),
    packageName: z.string().default(env.DEFAULT_PACKAGE_NAME),
    purchaseToken: z.string().min(1),
  }),
]);

export function createPurchaseRouter(googlePlayService: GooglePlayService): Router {
  const router = Router();

  // 1. Verify giao dịch và lưu vào MongoDB
  router.post('/google/verify', async (req: Request, res: Response) => {
    const parsed = verifySchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Dữ liệu đầu vào không hợp lệ',
        errors: parsed.error.flatten(),
      });
      return;
    }

    const payload = parsed.data;

    try {
      // Kiểm tra chống nạp lặp (Idempotency): Nếu purchaseToken đã tồn tại trong DB
      const existingPurchase = await PurchaseModel.findOne({
        purchaseToken: payload.purchaseToken,
      });

      if (existingPurchase) {
        res.status(409).json({
          success: false,
          message: 'Giao dịch này đã được xử lý trước đó (trùng purchaseToken)',
          data: existingPurchase,
        });
        return;
      }

      // Gọi Google Play API xác thực (hoặc dùng dữ liệu giả lập nếu bật MOCK_GOOGLE_VERIFY)
      const result = env.MOCK_GOOGLE_VERIFY
        ? {
            valid: true,
            type: payload.type,
            orderId: `GPA.MOCK-${Date.now()}`,
            productId: payload.type === 'PRODUCT' ? payload.productId : 'vip_monthly',
            state: payload.type === 'PRODUCT' ? 'PURCHASED' : 'SUBSCRIPTION_STATE_ACTIVE',
            acknowledged: true,
            consumed: payload.type === 'PRODUCT' ? payload.isConsumable : false,
            expiryTime:
              payload.type === 'SUBSCRIPTION'
                ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
                : null,
          }
        : payload.type === 'PRODUCT'
          ? await googlePlayService.verifyProduct(payload)
          : await googlePlayService.verifySubscription(payload);

      // Lưu kết quả vào MongoDB
      const savedPurchase = await PurchaseModel.create({
        userId: payload.userId,
        orderId: result.orderId,
        purchaseToken: payload.purchaseToken,
        packageName: payload.packageName,
        productId: result.productId,
        type: result.type,
        state: result.state,
        valid: result.valid,
        acknowledged: result.acknowledged,
        consumed: result.consumed,
        expiryTime: result.expiryTime ? new Date(result.expiryTime) : null,
      });

      res.status(200).json({
        success: true,
        data: savedPurchase,
      });
    } catch (error: unknown) {
      // Bắt lỗi trùng key (code 11000) nếu client spam 2 request cùng 1 mili-giây
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code: number }).code === 11000
      ) {
        res.status(409).json({
          success: false,
          message: 'Giao dịch bị trùng lặp (orderId hoặc purchaseToken đã tồn tại)',
        });
        return;
      }

      const message =
        error instanceof Error ? error.message : 'Lỗi khi xác thực hoặc lưu giao dịch';
      console.error('[VerifyAndSaveError]:', error);
      res.status(502).json({ success: false, message });
    }
  });

  // 2. Lấy lịch sử giao dịch theo userId
  router.get('/history/:userId', async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;
      const purchases = await PurchaseModel.find({ userId })
        .sort({ createdAt: -1 })
        .limit(50);

      res.status(200).json({
        success: true,
        total: purchases.length,
        data: purchases,
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Lỗi truy vấn lịch sử giao dịch';
      res.status(500).json({ success: false, message });
    }
  });

  return router;
}