import fs from 'fs';
import path from 'path';
import { SecretManagerServiceClient } from '@google-cloud/secret-manager';

export interface GoogleServiceAccountCredentials {
  client_email: string;
  private_key: string;
  [key: string]: unknown;
}

export interface AppleAppStoreCredentials {
  issuerId: string;
  keyId: string;
  privateKey: string; // Nội dung file .p8
}

export interface ISecretManagerService {
  createOrUpdateSecret(projectId: string, credentials: GoogleServiceAccountCredentials): Promise<string>;
  getSecret(secretRef: string): Promise<GoogleServiceAccountCredentials>;
  createOrUpdateAppleSecret(projectId: string, credentials: AppleAppStoreCredentials): Promise<string>;
  getAppleSecret(secretRef: string): Promise<AppleAppStoreCredentials>;
  deleteSecret(secretRef: string): Promise<void>;
}

// 1. Bản giả lập lưu vào .mock-vault.json khi chạy local
class LocalMockSecretManagerService implements ISecretManagerService {
  private readonly vaultPath = path.resolve(process.cwd(), '.mock-vault.json');

  private readVault(): Record<string, unknown> {
    if (!fs.existsSync(this.vaultPath)) return {};
    const raw = fs.readFileSync(this.vaultPath, 'utf-8').trim();
    return raw ? JSON.parse(raw) : {};
  }

  private writeVault(data: Record<string, unknown>): void {
    fs.writeFileSync(this.vaultPath, JSON.stringify(data, null, 2), 'utf-8');
  }

  async createOrUpdateSecret(projectId: string, credentials: GoogleServiceAccountCredentials): Promise<string> {
    const secretRef = `mock://secrets/iap-sa-${projectId}`;
    const vault = this.readVault();
    vault[secretRef] = credentials;
    this.writeVault(vault);
    return secretRef;
  }

  async getSecret(secretRef: string): Promise<GoogleServiceAccountCredentials> {
    const vault = this.readVault();
    const secret = vault[secretRef] as GoogleServiceAccountCredentials | undefined;
    if (!secret) {
      throw new Error(`Không tìm thấy Google secret: ${secretRef}`);
    }
    return secret;
  }

  async createOrUpdateAppleSecret(projectId: string, credentials: AppleAppStoreCredentials): Promise<string> {
    const secretRef = `mock://secrets/iap-apple-${projectId}`;
    const vault = this.readVault();
    vault[secretRef] = credentials;
    this.writeVault(vault);
    return secretRef;
  }

  async getAppleSecret(secretRef: string): Promise<AppleAppStoreCredentials> {
    const vault = this.readVault();
    const secret = vault[secretRef] as AppleAppStoreCredentials | undefined;
    if (!secret) {
      throw new Error(`Không tìm thấy Apple secret: ${secretRef}`);
    }
    return secret;
  }

  async deleteSecret(secretRef: string): Promise<void> {
    const vault = this.readVault();
    if (secretRef in vault) {
      delete vault[secretRef];
      this.writeVault(vault);
    }
  }
}

// 2. Bản chạy thật trên Google Cloud Secret Manager
class GcpSecretManagerService implements ISecretManagerService {
  private client: SecretManagerServiceClient | null = null;

  private getClient(): SecretManagerServiceClient {
    if (!this.client) {
      this.client = new SecretManagerServiceClient();
    }
    return this.client;
  }

  private getGcpProjectId(): string {
    const gcpProjectId = process.env.GCP_PROJECT_ID;
    if (!gcpProjectId) {
      throw new Error('Thiếu biến môi trường GCP_PROJECT_ID khi tắt chế độ MOCK_SECRET_MANAGER');
    }
    return gcpProjectId;
  }

  private async upsertJsonSecret(secretId: string, payload: unknown): Promise<string> {
    const client = this.getClient();
    const gcpProjectId = this.getGcpProjectId();
    const parent = `projects/${gcpProjectId}`;
    const secretName = `${parent}/secrets/${secretId}`;

    try {
      await client.createSecret({
        parent,
        secretId,
        secret: { replication: { automatic: {} } },
      });
    } catch (err: any) {
      // Mã 6 = ALREADY_EXISTS -> bỏ qua để thêm version mới
      if (err?.code !== 6) throw err;
    }

    await client.addSecretVersion({
      parent: secretName,
      payload: { data: Buffer.from(JSON.stringify(payload), 'utf-8') },
    });

    return `${secretName}/versions/latest`;
  }

  private async accessJsonSecret<T>(secretRef: string): Promise<T> {
    const client = this.getClient();
    const [version] = await client.accessSecretVersion({ name: secretRef });
    const raw = version.payload?.data?.toString('utf-8');
    if (!raw) {
      throw new Error(`Secret rỗng tại ${secretRef}`);
    }
    return JSON.parse(raw) as T;
  }

  async createOrUpdateSecret(projectId: string, credentials: GoogleServiceAccountCredentials): Promise<string> {
    return this.upsertJsonSecret(`iap-sa-${projectId}`, credentials);
  }

  async getSecret(secretRef: string): Promise<GoogleServiceAccountCredentials> {
    return this.accessJsonSecret<GoogleServiceAccountCredentials>(secretRef);
  }

  async createOrUpdateAppleSecret(projectId: string, credentials: AppleAppStoreCredentials): Promise<string> {
    return this.upsertJsonSecret(`iap-apple-${projectId}`, credentials);
  }

  async getAppleSecret(secretRef: string): Promise<AppleAppStoreCredentials> {
    return this.accessJsonSecret<AppleAppStoreCredentials>(secretRef);
  }

  async deleteSecret(secretRef: string): Promise<void> {
    const client = this.getClient();
    // Chuyển projects/.../secrets/<id>/versions/latest -> projects/.../secrets/<id>
    const secretName = secretRef.replace(/\/versions\/[^/]+$/, '');
    try {
      await client.deleteSecret({ name: secretName });
    } catch (err: any) {
      // Mã 5 = NOT_FOUND -> coi như đã xóa
      if (err?.code !== 5) throw err;
    }
  }
}

// 3. Facade tự động chuyển đổi giữa Mock và GCP thật
class SecretManagerFacade implements ISecretManagerService {
  private readonly mockService = new LocalMockSecretManagerService();
  private readonly gcpService = new GcpSecretManagerService();

  private getProvider(): ISecretManagerService {
    return process.env.MOCK_SECRET_MANAGER?.trim() === 'true'
      ? this.mockService
      : this.gcpService;
  }

  createOrUpdateSecret(projectId: string, credentials: GoogleServiceAccountCredentials): Promise<string> {
    return this.getProvider().createOrUpdateSecret(projectId, credentials);
  }

  getSecret(secretRef: string): Promise<GoogleServiceAccountCredentials> {
    return this.getProvider().getSecret(secretRef);
  }

  createOrUpdateAppleSecret(projectId: string, credentials: AppleAppStoreCredentials): Promise<string> {
    return this.getProvider().createOrUpdateAppleSecret(projectId, credentials);
  }

  getAppleSecret(secretRef: string): Promise<AppleAppStoreCredentials> {
    return this.getProvider().getAppleSecret(secretRef);
  }

  deleteSecret(secretRef: string): Promise<void> {
    return this.getProvider().deleteSecret(secretRef);
  }
}

export const secretManagerService = new SecretManagerFacade();