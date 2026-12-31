import mongoose, { Schema, Document } from 'mongoose';

export interface IPurchase extends Document {
  projectId: string;
  platform: 'GOOGLE' | 'APPLE';
  userId: string;
  packageName?: string;
  bundleId?: string;
  productId: string;
  purchaseToken?: string;
  transactionId?: string;
  originalTransactionId?: string;
  orderId?: string;
  type: 'PRODUCT' | 'SUBSCRIPTION';
  state: string;
  acknowledged: boolean;
  consumed: boolean;
  expiryTime?: number;
  environment?: 'PRODUCTION' | 'SANDBOX';
  createdAt: Date;
  updatedAt: Date;
}

const PurchaseSchema = new Schema<IPurchase>(
  {
    projectId: { type: String, required: true, index: true },
    platform: {
      type: String,
      enum: ['GOOGLE', 'APPLE'],
      default: 'GOOGLE',
      index: true,
    },
    userId: { type: String, required: true, index: true },
    packageName: { type: String },
    bundleId: { type: String },
    productId: { type: String, required: true },
    purchaseToken: { type: String },
    transactionId: { type: String },
    originalTransactionId: { type: String },
    orderId: { type: String },
    type: { type: String, enum: ['PRODUCT', 'SUBSCRIPTION'], required: true },
    state: { type: String, required: true },
    acknowledged: { type: Boolean, default: false },
    consumed: { type: Boolean, default: false },
    expiryTime: { type: Number },
    environment: { type: String, enum: ['PRODUCTION', 'SANDBOX'] },
  },
  { timestamps: true }
);

// Chặn trùng hóa đơn Google (chỉ áp dụng khi purchaseToken là string)
PurchaseSchema.index(
  { projectId: 1, purchaseToken: 1 },
  { unique: true, partialFilterExpression: { purchaseToken: { $type: 'string' } } }
);

// Chặn trùng hóa đơn Apple (chỉ áp dụng khi transactionId là string)
PurchaseSchema.index(
  { projectId: 1, transactionId: 1 },
  { unique: true, partialFilterExpression: { transactionId: { $type: 'string' } } }
);

export const PurchaseModel = mongoose.model<IPurchase>('Purchase', PurchaseSchema);