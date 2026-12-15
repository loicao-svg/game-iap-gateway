import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { GooglePlayService } from '../services/googlePlay.service';

const verifySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('PRODUCT'),
    packageName: z.string().default(env.DEFAULT_PACKAGE_NAME),
    productId: z.string().min(1),
    purchaseToken: z.string().min(1),
    isConsumable: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('SUBSCRIPTION'),
    packageName: z.string().default(env.DEFAULT_PACKAGE_NAME),
    purchaseToken: z.string().min(1),
  }),
]);

export function createPurchaseRouter(googlePlayService: GooglePlayService): Router {
  const router = Router();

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

    try {
      const payload = parsed.data;
      const result =
        payload.type === 'PRODUCT'
          ? await googlePlayService.verifyProduct(payload)
          : await googlePlayService.verifySubscription(payload);

      res.status(200).json({ success: true, data: result });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Lỗi kết nối Google Play API';
      console.error('[VerifyError]:', error);
      res.status(502).json({ success: false, message });
    }
  });

  return router;
}