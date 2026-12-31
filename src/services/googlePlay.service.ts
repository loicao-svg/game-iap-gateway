import { google, androidpublisher_v3 } from 'googleapis';
import { GoogleServiceAccountCredentials } from './secretManager.service';

export interface VerificationResult {
  valid: boolean;
  state: string;
  orderId?: string;
  productId: string;
  acknowledged: boolean;
  consumed: boolean;
  expiryTime?: number;
}

export class GooglePlayService {
  // Tạo client ngắn hạn chỉ dùng cho 1 request, xong request tự giải phóng
  private createClient(credentials: GoogleServiceAccountCredentials): androidpublisher_v3.Androidpublisher {
    const normalizedCredentials: GoogleServiceAccountCredentials = {
      ...credentials,
      // Phòng trường hợp JSON thật bị escape "\\n" thay vì xuống dòng "\n"
      private_key: credentials.private_key.replace(/\\n/g, '\n'),
    };

    const auth = new google.auth.GoogleAuth({
      credentials: normalizedCredentials,
      scopes: ['https://www.googleapis.com/auth/androidpublisher'],
    });
    return google.androidpublisher({ version: 'v3', auth });
  }

  async verifyAndFinalizeProduct(params: {
    credentials: GoogleServiceAccountCredentials;
    packageName: string;
    productId: string;
    purchaseToken: string;
    isConsumable: boolean;
  }): Promise<VerificationResult> {
    // Thoát sớm ở chế độ Mock — không parse MOCK_KEY hay gọi Google Play thật
    if (process.env.MOCK_GOOGLE_VERIFY?.trim() === 'true') {
      if (params.purchaseToken.startsWith('invalid')) {
        return {
          valid: false,
          state: 'CANCELED',
          productId: params.productId,
          acknowledged: false,
          consumed: false,
        };
      }
      return {
        valid: true,
        state: 'PURCHASED',
        orderId: `GPA.MOCK-${Date.now()}`,
        productId: params.productId,
        acknowledged: true,
        consumed: params.isConsumable,
      };
    }

    const client = this.createClient(params.credentials);

    // Bước 6 & 7: Hỏi Google Play kiểm tra hóa đơn
    const res = await client.purchases.products.get({
      packageName: params.packageName,
      productId: params.productId,
      token: params.purchaseToken,
    });

    const data = res.data;
    const isPurchased = data.purchaseState === 0;

    if (!isPurchased) {
      return {
        valid: false,
        state: data.purchaseState === 2 ? 'PENDING' : 'CANCELED',
        orderId: data.orderId ?? undefined,
        productId: params.productId,
        acknowledged: data.acknowledgementState === 1,
        consumed: data.consumptionState === 1,
      };
    }

    let acknowledged = data.acknowledgementState === 1;
    let consumed = data.consumptionState === 1;

    // Bước 8: Chốt đơn với Google (consume hoặc acknowledge)
    if (params.isConsumable && !consumed) {
      await client.purchases.products.consume({
        packageName: params.packageName,
        productId: params.productId,
        token: params.purchaseToken,
      });
      consumed = true;
      acknowledged = true;
    } else if (!params.isConsumable && !acknowledged) {
      await client.purchases.products.acknowledge({
        packageName: params.packageName,
        productId: params.productId,
        token: params.purchaseToken,
      });
      acknowledged = true;
    }

    return {
      valid: true,
      state: 'PURCHASED',
      orderId: data.orderId ?? undefined,
      productId: params.productId,
      acknowledged,
      consumed,
    };
  }

  async verifyAndFinalizeSubscription(params: {
    credentials: GoogleServiceAccountCredentials;
    packageName: string;
    productId: string;
    purchaseToken: string;
  }): Promise<VerificationResult> {
    // Thoát sớm ở chế độ Mock — không parse MOCK_KEY hay gọi Google Play thật
    if (process.env.MOCK_GOOGLE_VERIFY?.trim() === 'true') {
      if (params.purchaseToken.startsWith('invalid')) {
        return {
          valid: false,
          state: 'SUBSCRIPTION_STATE_EXPIRED',
          productId: params.productId,
          acknowledged: false,
          consumed: false,
          expiryTime: Date.now() - 10000,
        };
      }
      return {
        valid: true,
        state: 'SUBSCRIPTION_STATE_ACTIVE',
        orderId: `GPA.MOCK-SUB-${Date.now()}`,
        productId: params.productId,
        acknowledged: true,
        consumed: false,
        expiryTime: Date.now() + 30 * 24 * 60 * 60 * 1000,
      };
    }

    const client = this.createClient(params.credentials);

    // Bước 6 & 7: Hỏi Google Play kiểm tra gói đăng ký
    const res = await client.purchases.subscriptionsv2.get({
      packageName: params.packageName,
      token: params.purchaseToken,
    });

    const data = res.data;
    const lineItem = data.lineItems?.[0];
    const resolvedProductId = lineItem?.productId || params.productId;
    const expiryTime = lineItem?.expiryTime ? new Date(lineItem.expiryTime).getTime() : 0;
    const state = data.subscriptionState || 'SUBSCRIPTION_STATE_UNSPECIFIED';

    const validStates = [
      'SUBSCRIPTION_STATE_ACTIVE',
      'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
      'SUBSCRIPTION_STATE_CANCELED',
    ];
    const isValid = validStates.includes(state) && expiryTime > Date.now();
    let acknowledged = data.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';

    if (!isValid) {
      return {
        valid: false,
        state,
        orderId: data.latestOrderId ?? undefined,
        productId: resolvedProductId,
        acknowledged,
        consumed: false,
        expiryTime,
      };
    }

    // Bước 8: Chốt đơn acknowledge cho gói đăng ký
    if (!acknowledged && resolvedProductId) {
      await client.purchases.subscriptions.acknowledge({
        packageName: params.packageName,
        subscriptionId: resolvedProductId,
        token: params.purchaseToken,
      });
      acknowledged = true;
    }

    return {
      valid: true,
      state,
      orderId: data.latestOrderId ?? undefined,
      productId: resolvedProductId,
      acknowledged,
      consumed: false,
      expiryTime,
    };
  }
}

export const googlePlayService = new GooglePlayService();