import mongoose, { Schema, Document } from 'mongoose';

export interface IProductConfig {
  productId: string;
  type: 'PRODUCT' | 'SUBSCRIPTION';
  isConsumable: boolean;
}

export interface IProject extends Document {
  projectId: string;
  name: string;
  // Cấu hình Google Play (tùy chọn nếu game chỉ chạy iOS)
  packageName?: string;
  secretRef?: string;
  // Cấu hình Apple App Store (tùy chọn nếu game chỉ chạy Android)
  bundleId?: string;
  appleSecretRef?: string;
  appleEnvironment: 'PRODUCTION' | 'SANDBOX';
  allowAppleSandboxFallback: boolean;
  // Xác thực & danh sách gói chung
  apiKeyHash: string;
  products: IProductConfig[];
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: Date;
  updatedAt: Date;
}

const ProductConfigSchema = new Schema<IProductConfig>(
  {
    productId: { type: String, required: true },
    type: { type: String, enum: ['PRODUCT', 'SUBSCRIPTION'], required: true },
    isConsumable: { type: Boolean, default: true },
  },
  { _id: false }
);

const ProjectSchema = new Schema<IProject>(
  {
    projectId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    packageName: { type: String, required: false },
    secretRef: { type: String, required: false },
    bundleId: { type: String, required: false },
    appleSecretRef: { type: String, required: false },
    appleEnvironment: {
      type: String,
      enum: ['PRODUCTION', 'SANDBOX'],
      default: 'PRODUCTION',
    },
    allowAppleSandboxFallback: { type: Boolean, default: true },
    apiKeyHash: { type: String, required: true, unique: true, index: true },
    products: { type: [ProductConfigSchema], default: [] },
    status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' },
  },
  { timestamps: true }
);

export const ProjectModel = mongoose.model<IProject>('Project', ProjectSchema);