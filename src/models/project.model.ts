import mongoose, { Schema, Document } from 'mongoose';

export interface IProductConfig {
  productId: string;
  type: 'PRODUCT' | 'SUBSCRIPTION';
  isConsumable: boolean; // Server tự quyết định consume hay acknowledge, không tin client
}

export interface IProject extends Document {
  projectId: string;
  name: string;
  packageName: string;
  apiKeyHash: string;
  secretRef: string;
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
    packageName: { type: String, required: true },
    apiKeyHash: { type: String, required: true, unique: true, index: true },
    secretRef: { type: String, required: true },
    products: { type: [ProductConfigSchema], default: [] },
    status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' },
  },
  { timestamps: true }
);

export const ProjectModel = mongoose.model<IProject>('Project', ProjectSchema);