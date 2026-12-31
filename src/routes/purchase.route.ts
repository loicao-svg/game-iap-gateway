import { Router } from 'express';
import { z } from 'zod';
import { authProjectMiddleware } from '../middlewares/authProject.middleware';
import { IProject } from '../models/project.model';
import { PurchaseModel } from '../models/purchase.model';
import { secretManagerService } from '../services/secretManager.service';
import { googlePlayService } from '../services/googlePlay.service';
import { appleStoreService } from '../services/appleStore.service';

const router = Router();
router.use(authProjectMiddleware);

const verifyPurchaseSchema = z
  .object({
    platform: z.enum(['GOOGLE', 'APPLE']).default('GOOGLE'),
    userId: z.string().min(1),
    productId: z.string().min(1),
    // Google Play
    purchaseToken: z.string().min(1).optional(),
    // Apple App Store (StoreKit 2)
    transactionId: z.string().min(1).optional(),
    originalTransactionId: z.string().min(1).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.platform === 'GOOGLE' && !data.purchaseToken) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['purchaseToken'],
        message: 'Thiếu purchaseToken cho giao dịch GOOGLE',
      });
    }
    if (data.platform === 'APPLE' && !data.transactionId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['transactionId'],
        message: 'Thiếu transactionId cho giao dịch APPLE',
      });
    }
  });

// 1. Xác thực hóa đơn (dùng chung cho Google Play & Apple App Store)
router.post('/verify', async (req, res) => {
  const parsed = verifyPurchaseSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Dữ liệu hóa đơn không hợp lệ', details: parsed.error.flatten() });
  }

  const project = (req as any).project as IProject;
  const { platform, userId, productId, purchaseToken, transactionId, originalTransactionId } = parsed.data;

  // Kiểm tra gói nạp có tồn tại trong cấu hình dự án không
  const productConfig = project.products.find((p) => p.productId === productId);
  if (!productConfig) {
    return res.status(400).json({ error: `productId "${productId}" chưa được cấu hình trong dự án` });
  }

  try {
    // ================= NHÁNH GOOGLE PLAY =================
    if (platform === 'GOOGLE') {
      if (!project.packageName || !project.secretRef) {
        return res.status(400).json({ error: 'Dự án chưa cấu hình thanh toán Google Play' });
      }

      const existing = await PurchaseModel.findOne({
        projectId: project.projectId,
        purchaseToken,
      });
      if (existing) {
        return res.status(409).json({ error: 'Hóa đơn đã được xử lý trước đó' });
      }

      const credentials = await secretManagerService.getSecret(project.secretRef);

      const result =
        productConfig.type === 'SUBSCRIPTION'
          ? await googlePlayService.verifyAndFinalizeSubscription({
              credentials,
              packageName: project.packageName,
              productId,
              purchaseToken: purchaseToken!,
            })
          : await googlePlayService.verifyAndFinalizeProduct({
              credentials,
              packageName: project.packageName,
              productId,
              purchaseToken: purchaseToken!,
              isConsumable: productConfig.isConsumable,
            });

      if (!result.valid) {
        return res.status(400).json({
          valid: false,
          state: result.state,
          error: 'Hóa đơn chưa thanh toán hoặc đã hết hạn',
        });
      }

      const saved = await PurchaseModel.create({
        projectId: project.projectId,
        platform: 'GOOGLE',
        userId,
        packageName: project.packageName,
        productId: result.productId,
        purchaseToken,
        orderId: result.orderId,
        type: productConfig.type,
        state: result.state,
        acknowledged: result.acknowledged,
        consumed: result.consumed,
        expiryTime: result.expiryTime,
      });

      return res.status(200).json({ valid: true, purchase: saved });
    }

    // ================= NHÁNH APPLE APP STORE =================
    if (!project.bundleId || !project.appleSecretRef) {
      return res.status(400).json({ error: 'Dự án chưa cấu hình thanh toán Apple App Store' });
    }

    const existing = await PurchaseModel.findOne({
      projectId: project.projectId,
      transactionId,
    });
    if (existing) {
      return res.status(409).json({ error: 'Hóa đơn Apple đã được xử lý trước đó' });
    }

    const appleCredentials = await secretManagerService.getAppleSecret(project.appleSecretRef);

    const result = await appleStoreService.verifyTransaction({
      credentials: appleCredentials,
      bundleId: project.bundleId,
      productId,
      transactionId: transactionId!,
      originalTransactionId,
      type: productConfig.type,
      isConsumable: productConfig.isConsumable,
      environment: project.appleEnvironment,
      allowSandboxFallback: project.allowAppleSandboxFallback,
    });

    if (!result.valid) {
      return res.status(400).json({
        valid: false,
        state: result.state,
        error: 'Hóa đơn Apple không hợp lệ, đã bị hoàn tiền hoặc đã hết hạn',
      });
    }

    const saved = await PurchaseModel.create({
      projectId: project.projectId,
      platform: 'APPLE',
      userId,
      bundleId: project.bundleId,
      productId: result.productId,
      transactionId: result.transactionId,
      originalTransactionId: result.originalTransactionId,
      orderId: result.orderId,
      type: productConfig.type,
      state: result.state,
      acknowledged: result.acknowledged,
      consumed: result.consumed,
      expiryTime: result.expiryTime,
      environment: result.environment,
    });

    return res.status(200).json({ valid: true, purchase: saved });
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'Hóa đơn đã được xử lý trước đó' });
    }
    console.error(`[VerifyError] project=${project.projectId} platform=${platform}`, error?.message || error);
    return res.status(502).json({
      error: 'Không thể xác thực hóa đơn với máy chủ thanh toán',
      detail: error?.message,
    });
  }
});

// 2. Xem lịch sử nạp theo người chơi (hỗ trợ lọc thêm ?platform=GOOGLE hoặc ?platform=APPLE)
router.get('/history/:userId', async (req, res) => {
  const project = (req as any).project as IProject;
  const { userId } = req.params;
  const platform = req.query.platform as string | undefined;

  const filter: Record<string, unknown> = {
    projectId: project.projectId,
    userId,
  };

  if (platform === 'GOOGLE' || platform === 'APPLE') {
    filter.platform = platform;
  }

  try {
    const purchases = await PurchaseModel.find(filter).sort({ createdAt: -1 }).lean();
    return res.status(200).json({ total: purchases.length, purchases });
  } catch (error: any) {
    console.error('[HistoryError]', error?.message || error);
    return res.status(500).json({ error: 'Lỗi khi lấy lịch sử giao dịch' });
  }
});

export default router;