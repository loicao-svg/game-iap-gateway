import fs from 'fs';
import path from 'path';
import { SecretManagerServiceClient } from '@google-cloud/secret-manager';

export interface GoogleServiceAccountCredentials {
  client_email: string;
  private_key: string;
  [key: string]: unknown;
}

export interface ISecretManagerService {
  createOrUpdateSecret(projectId: string, serviceAccountJson: GoogleServiceAccountCredentials): Promise<string>;
  getSecret(secretRef: string): Promise<GoogleServiceAccountCredentials>;
  deleteSecret(secretRef: string): Promise<void>;
}

// Chế độ Mock lưu tạm ra file .mock-vault.json để test local
class LocalMockSecretManagerService implements ISecretManagerService {
  private vaultFile = path.resolve(process.cwd(), '.mock-vault.json');

  private readVault(): Record<string, GoogleServiceAccountCredentials> {
    if (!fs.existsSync(this.vaultFile)) return {};
    return JSON.parse(fs.readFileSync(this.vaultFile, 'utf8'));
  }

  private writeVault(data: Record<string, GoogleServiceAccountCredentials>) {
    fs.writeFileSync(this.vaultFile, JSON.stringify(data, null, 2), 'utf8');
  }

  async createOrUpdateSecret(
    projectId: string,
    serviceAccountJson: GoogleServiceAccountCredentials
  ): Promise<string> {
    const vault = this.readVault();
    const secretRef = `mock://secrets/iap-sa-${projectId}`;
    vault[secretRef] = serviceAccountJson;
    this.writeVault(vault);
    return secretRef;
  }

  async getSecret(secretRef: string): Promise<GoogleServiceAccountCredentials> {
    const vault = this.readVault();
    const secret = vault[secretRef];
    if (!secret) throw new Error(`[MockVault] Không tìm thấy secret: ${secretRef}`);
    return secret;
  }

  async deleteSecret(secretRef: string): Promise<void> {
    const vault = this.readVault();
    delete vault[secretRef];
    this.writeVault(vault);
  }
}

// Chế độ thật nối Google Cloud Secret Manager
class GcpSecretManagerService implements ISecretManagerService {
  private client = new SecretManagerServiceClient();

  private getGcpProjectId(): string {
    const id = process.env.GCP_PROJECT_ID;
    if (!id) throw new Error('Thiếu biến môi trường GCP_PROJECT_ID');
    return id;
  }

  async createOrUpdateSecret(
    projectId: string,
    serviceAccountJson: GoogleServiceAccountCredentials
  ): Promise<string> {
    const secretId = `iap-sa-${projectId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const parent = `projects/${this.getGcpProjectId()}`;
    const secretName = `${parent}/secrets/${secretId}`;

    try {
      await this.client.getSecret({ name: secretName });
    } catch {
      await this.client.createSecret({
        parent,
        secretId,
        secret: { replication: { automatic: {} } },
      });
    }

    await this.client.addSecretVersion({
      parent: secretName,
      payload: { data: Buffer.from(JSON.stringify(serviceAccountJson), 'utf8') },
    });

    return `${secretName}/versions/latest`;
  }

  async getSecret(secretRef: string): Promise<GoogleServiceAccountCredentials> {
    const [version] = await this.client.accessSecretVersion({ name: secretRef });
    const rawPayload = version.payload?.data?.toString();
    if (!rawPayload) throw new Error(`Không đọc được secret từ ${secretRef}`);
    return JSON.parse(rawPayload) as GoogleServiceAccountCredentials;
  }

  async deleteSecret(secretRef: string): Promise<void> {
    const secretName = secretRef.replace(/\/versions\/[^/]+$/, '');
    await this.client.deleteSecret({ name: secretName });
  }
}

// Tự chọn Mock hay GCP thật dựa vào biến MOCK_SECRET_MANAGER trong .env
class SecretManagerFacade implements ISecretManagerService {
  private mock = new LocalMockSecretManagerService();
  private gcp?: GcpSecretManagerService;

  private getProvider(): ISecretManagerService {
    if (process.env.MOCK_SECRET_MANAGER === 'true') {
      return this.mock;
    }
    if (!this.gcp) this.gcp = new GcpSecretManagerService();
    return this.gcp;
  }

  createOrUpdateSecret(projectId: string, sa: GoogleServiceAccountCredentials) {
    return this.getProvider().createOrUpdateSecret(projectId, sa);
  }
  getSecret(secretRef: string) {
    return this.getProvider().getSecret(secretRef);
  }
  deleteSecret(secretRef: string) {
    return this.getProvider().deleteSecret(secretRef);
  }
}

export const secretManagerService = new SecretManagerFacade();