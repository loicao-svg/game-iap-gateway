import { google, androidpublisher_v3 } from 'googleapis';

export interface VerifyProductParams {
  packageName: string;
  productId: string;
  purchaseToken: string;
  isConsumable: boolean;
}

export interface VerifySubscriptionParams {
  packageName: string;
  purchaseToken: string;
}

export interface VerificationResponse {
  valid: boolean;
  type: 'PRODUCT' | 'SUBSCRIPTION';
  orderId: string | null;
  productId: string | null;
  state: string;
  acknowledged: boolean;
  consumed: boolean;
  expiryTime?: string | null;
}

export class GooglePlayService {
  private readonly publisher: androidpublisher_v3.Androidpublisher;

  constructor(keyFilePath: string) {
    const auth = new google.auth.GoogleAuth({
      keyFile: keyFilePath,
      scopes: ['https://www.googleapis.com/auth/androidpublisher'],
    });

    this.publisher = google.androidpublisher({
      version: 'v3',
      auth,
    });
  }

  async verifyProduct(params: VerifyProductParams): Promise<VerificationResponse> {
    const { packageName, productId, purchaseToken, isConsumable } = params;

    const { data } = await this.publisher.purchases.products.get({
      packageName,
      productId,
      token: purchaseToken,
    });

    // purchaseState: 0 = Đã thanh toán, 1 = Hủy, 2 = Đang chờ
    const isPurchased = data.purchaseState === 0;
    let isAcknowledged = data.acknowledgementState === 1;
    let isConsumed = data.consumptionState === 1;

    if (!isPurchased) {
      return {
        valid: false,
        type: 'PRODUCT',
        orderId: data.orderId ?? null,
        productId,
        state: data.purchaseState === 2 ? 'PENDING' : 'CANCELED',
        acknowledged: isAcknowledged,
        consumed: isConsumed,
      };
    }

    if (isConsumable && !isConsumed) {
      await this.publisher.purchases.products.consume({
        packageName,
        productId,
        token: purchaseToken,
      });
      isConsumed = true;
      isAcknowledged = true;
    } else if (!isConsumable && !isAcknowledged) {
      await this.publisher.purchases.products.acknowledge({
        packageName,
        productId,
        token: purchaseToken,
      });
      isAcknowledged = true;
    }

    return {
      valid: true,
      type: 'PRODUCT',
      orderId: data.orderId ?? null,
      productId,
      state: 'PURCHASED',
      acknowledged: isAcknowledged,
      consumed: isConsumed,
    };
  }

  async verifySubscription(
    params: VerifySubscriptionParams
  ): Promise<VerificationResponse> {
    const { packageName, purchaseToken } = params;

    const { data } = await this.publisher.purchases.subscriptionsv2.get({
      packageName,
      token: purchaseToken,
    });

    const lineItem = data.lineItems?.[0];
    const productId = lineItem?.productId ?? null;
    const expiryTime = lineItem?.expiryTime ?? null;
    const state = data.subscriptionState ?? 'SUBSCRIPTION_STATE_UNSPECIFIED';

    const activeStates = [
      'SUBSCRIPTION_STATE_ACTIVE',
      'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
      'SUBSCRIPTION_STATE_CANCELED',
    ];

    const isNotExpired = expiryTime
      ? new Date(expiryTime).getTime() > Date.now()
      : false;

    const isValid = activeStates.includes(state) && isNotExpired;
    let isAcknowledged =
      data.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';

    if (isValid && !isAcknowledged && productId) {
      await this.publisher.purchases.subscriptions.acknowledge({
        packageName,
        subscriptionId: productId,
        token: purchaseToken,
      });
      isAcknowledged = true;
    }

    return {
      valid: isValid,
      type: 'SUBSCRIPTION',
      orderId: data.latestOrderId ?? null,
      productId,
      state,
      acknowledged: isAcknowledged,
      consumed: false,
      expiryTime,
    };
  }
}