import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { AppleAppStoreCredentials } from './secretManager.service';

export interface AppleVerificationResult {
  valid: boolean;
  state: string;
  orderId?: string;
  transactionId: string;
  originalTransactionId?: string;
  productId: string;
  acknowledged: boolean;
  consumed: boolean;
  expiryTime?: number;
  environment?: 'PRODUCTION' | 'SANDBOX';
}

interface AppleTransactionPayload {
  transactionId: string;
  originalTransactionId: string;
  bundleId: string;
  productId: string;
  purchaseDate?: number;
  expiresDate?: number;
  revocationDate?: number;
  revocationReason?: number;
  environment?: string;
  type?: string;
}

const APPLE_API_BASE = {
  PRODUCTION: 'https://api.storekit.itunes.apple.com',
  SANDBOX: 'https://api.storekit-sandbox.itunes.apple.com',
} as const;

export class AppleStoreService {
  // Bước 6: Tự ký ES256 JWT ngắn hạn bằng khóa .p8 (hết hạn sau 5 phút)
  private createAppleJwt(credentials: AppleAppStoreCredentials, bundleId: string): string {
    const now = Math.floor(Date.now() / 1000);
    const normalizedPrivateKey = credentials.privateKey.replace(/\\n/g, '\n');

    return jwt.sign(
      {
        iss: credentials.issuerId,
        iat: now,
        exp: now + 300,
        aud: 'appstoreconnect-v1',
        bid: bundleId,
      },
      normalizedPrivateKey,
      {
        algorithm: 'ES256',
        header: {
          alg: 'ES256',
          kid: credentials.keyId,
          typ: 'JWT',
        },
      }
    );
  }

  // Bước 8: Xác thực chuỗi chứng chỉ x5c và chữ ký số ES256 của Apple JWS
  private verifyAndDecodeJws<T>(jws: string): T {
    const parts = jws.split('.');
    if (parts.length !== 3) {
      throw new Error('Chuỗi JWS từ Apple không đúng định dạng');
    }

    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8')) as {
      alg?: string;
      x5c?: string[];
    };

    if (!header.x5c || header.x5c.length === 0) {
      throw new Error('JWS của Apple thiếu chuỗi chứng chỉ x5c');
    }

    // Dựng danh sách chứng chỉ X.509 từ header x5c
    const certs = header.x5c.map(
      (derBase64) => new crypto.X509Certificate(Buffer.from(derBase64, 'base64'))
    );

    // Kiểm tra tính liên kết trong chuỗi chứng chỉ: cert[i] phải được ký bởi cert[i+1]
    for (let i = 0; i < certs.length - 1; i++) {
      if (!certs[i].verify(certs[i + 1].publicKey)) {
        throw new Error('Chuỗi chứng chỉ x5c của Apple không hợp lệ');
      }
    }

    // Kiểm tra chứng chỉ lá còn hiệu lực
    const leafCert = certs[0];
    const now = Date.now();
    if (now < Date.parse(leafCert.validFrom) || now > Date.parse(leafCert.validTo)) {
      throw new Error('Chứng chỉ ký JWS của Apple đã hết hạn');
    }

    // Lưu ý cho môi trường Production nghiêm ngặt:
    // Nên đối chiếu thêm fingerprint của certs[certs.length - 1] với Apple Root CA - G3.

    const decoded = jwt.verify(jws, leafCert.publicKey, {
      algorithms: ['ES256'],
    });

    return decoded as T;
  }

  private async requestAppleApi(
    path: string,
    token: string,
    environment: 'PRODUCTION' | 'SANDBOX'
  ): Promise<{ ok: boolean; status: number; data: any }> {
    const url = `${APPLE_API_BASE[environment]}${path}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });

    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  }

  private async fetchWithFallback(params: {
    path: string;
    token: string;
    preferredEnv: 'PRODUCTION' | 'SANDBOX';
    allowSandboxFallback: boolean;
  }): Promise<{ data: any; environment: 'PRODUCTION' | 'SANDBOX' }> {
    const firstRes = await this.requestAppleApi(params.path, params.token, params.preferredEnv);
    if (firstRes.ok) {
      return { data: firstRes.data, environment: params.preferredEnv };
    }

    // Apple trả 404 / errorCode 4040010 khi giao dịch là Sandbox nhưng đang hỏi Production
    const isNotFound = firstRes.status === 404 || firstRes.data?.errorCode === 4040010;
    if (params.preferredEnv === 'PRODUCTION' && params.allowSandboxFallback && isNotFound) {
      const sandboxRes = await this.requestAppleApi(params.path, params.token, 'SANDBOX');
      if (sandboxRes.ok) {
        return { data: sandboxRes.data, environment: 'SANDBOX' };
      }
      throw new Error(
        `Apple Sandbox API lỗi (${sandboxRes.status}): ${JSON.stringify(sandboxRes.data)}`
      );
    }

    throw new Error(
      `Apple API (${params.preferredEnv}) lỗi (${firstRes.status}): ${JSON.stringify(firstRes.data)}`
    );
  }

  async verifyTransaction(params: {
    credentials: AppleAppStoreCredentials;
    bundleId: string;
    productId: string;
    transactionId: string;
    originalTransactionId?: string;
    type: 'PRODUCT' | 'SUBSCRIPTION';
    isConsumable: boolean;
    environment?: 'PRODUCTION' | 'SANDBOX';
    allowSandboxFallback?: boolean;
  }): Promise<AppleVerificationResult> {
    // Thoát sớm ở chế độ Mock — không đọc khóa .p8 giả hay gọi Apple thật
    if (process.env.MOCK_APPLE_VERIFY?.trim() === 'true') {
      if (params.transactionId.startsWith('invalid')) {
        return {
          valid: false,
          state: params.type === 'SUBSCRIPTION' ? 'SUBSCRIPTION_STATE_EXPIRED' : 'REVOKED',
          transactionId: params.transactionId,
          originalTransactionId: params.originalTransactionId || params.transactionId,
          productId: params.productId,
          acknowledged: false,
          consumed: false,
          environment: 'SANDBOX',
        };
      }

      if (params.type === 'SUBSCRIPTION') {
        return {
          valid: true,
          state: 'SUBSCRIPTION_STATE_ACTIVE',
          orderId: `APPLE.MOCK-SUB-${params.transactionId}`,
          transactionId: params.transactionId,
          originalTransactionId: params.originalTransactionId || params.transactionId,
          productId: params.productId,
          acknowledged: true,
          consumed: false,
          expiryTime: Date.now() + 30 * 24 * 60 * 60 * 1000,
          environment: 'SANDBOX',
        };
      }

      return {
        valid: true,
        state: 'PURCHASED',
        orderId: `APPLE.MOCK-${params.transactionId}`,
        transactionId: params.transactionId,
        originalTransactionId: params.originalTransactionId || params.transactionId,
        productId: params.productId,
        acknowledged: true,
        consumed: params.isConsumable,
        environment: 'SANDBOX',
      };
    }

    const preferredEnv = params.environment || 'PRODUCTION';
    const allowSandboxFallback = params.allowSandboxFallback ?? true;
    const token = this.createAppleJwt(params.credentials, params.bundleId);

    // Bước 6 & 7: Gọi Apple App Store Server API
    let signedTransactionInfo: string | undefined;
    let subscriptionStatusCode: number | undefined;
    let resolvedEnv: 'PRODUCTION' | 'SANDBOX' = preferredEnv;

    if (params.type === 'SUBSCRIPTION') {
      const lookupId = params.originalTransactionId || params.transactionId;
      const result = await this.fetchWithFallback({
        path: `/inApps/v1/subscriptions/${encodeURIComponent(lookupId)}`,
        token,
        preferredEnv,
        allowSandboxFallback,
      });
      resolvedEnv = result.environment;

      const lastItem = result.data?.data?.[0]?.lastTransactions?.[0];
      signedTransactionInfo = lastItem?.signedTransactionInfo;
      subscriptionStatusCode = lastItem?.status; // 1: Active, 2: Expired, 3: Billing Retry, 4: Grace Period, 5: Revoked
    } else {
      const result = await this.fetchWithFallback({
        path: `/inApps/v1/transactions/${encodeURIComponent(params.transactionId)}`,
        token,
        preferredEnv,
        allowSandboxFallback,
      });
      resolvedEnv = result.environment;
      signedTransactionInfo = result.data?.signedTransactionInfo;
    }

    if (!signedTransactionInfo) {
      return {
        valid: false,
        state: 'NOT_FOUND',
        transactionId: params.transactionId,
        originalTransactionId: params.originalTransactionId,
        productId: params.productId,
        acknowledged: false,
        consumed: false,
        environment: resolvedEnv,
      };
    }

    // Bước 8: Xác thực chữ ký JWS & đối chiếu 4 điều kiện bắt buộc
    const payload = this.verifyAndDecodeJws<AppleTransactionPayload>(signedTransactionInfo);

    // Điều kiện 1 & 2: Đúng app (bundleId) và đúng gói (productId)
    if (payload.bundleId !== params.bundleId || payload.productId !== params.productId) {
      return {
        valid: false,
        state: 'MISMATCHED_PAYLOAD',
        transactionId: payload.transactionId || params.transactionId,
        originalTransactionId: payload.originalTransactionId,
        productId: payload.productId || params.productId,
        acknowledged: false,
        consumed: false,
        environment: resolvedEnv,
      };
    }

    // Điều kiện 3: Chưa bị hoàn tiền / thu hồi
    if (payload.revocationDate) {
      return {
        valid: false,
        state: 'REVOKED',
        transactionId: payload.transactionId,
        originalTransactionId: payload.originalTransactionId,
        productId: payload.productId,
        acknowledged: false,
        consumed: false,
        expiryTime: payload.expiresDate,
        environment: resolvedEnv,
      };
    }

    // Điều kiện 4: Nếu là gói đăng ký thì phải còn hạn & trạng thái đang hoạt động
    if (params.type === 'SUBSCRIPTION') {
      const expiresDate = payload.expiresDate || 0;
      const isStatusValid =
        subscriptionStatusCode === undefined || [1, 4].includes(subscriptionStatusCode);
      const isActive = isStatusValid && expiresDate > Date.now();

      return {
        valid: isActive,
        state: isActive ? 'SUBSCRIPTION_STATE_ACTIVE' : 'SUBSCRIPTION_STATE_EXPIRED',
        orderId: payload.transactionId,
        transactionId: payload.transactionId,
        originalTransactionId: payload.originalTransactionId,
        productId: payload.productId,
        acknowledged: isActive,
        consumed: false,
        expiryTime: expiresDate,
        environment: resolvedEnv,
      };
    }

    // Đồ mua 1 lần (Consumable / Non-consumable): Apple không có lệnh chốt đơn phía server
    return {
      valid: true,
      state: 'PURCHASED',
      orderId: payload.transactionId,
      transactionId: payload.transactionId,
      originalTransactionId: payload.originalTransactionId,
      productId: payload.productId,
      acknowledged: true,
      consumed: params.isConsumable,
      environment: resolvedEnv,
    };
  }
}

export const appleStoreService = new AppleStoreService();