import mongoose, { Schema, Document } from 'mongoose';

export interface IPurchase extends Document {
  projectId: string;
  userId: string;
  packageName: string;
  productId: string;
  purchaseToken: string;
  orderId?: string;
  type: 'PRODUCT' | 'SUBSCRIPTION';
  state: string;
  valid: boolean;
  acknowledged: boolean;
  consumed: boolean;
  expiryTime?: number;
  createdAt: Date;
}

const PurchaseSchema = new Schema<IPurchase>(
  {
    projectId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    packageName: { type: String, required: true },
    productId: { type: String, required: true },
    purchaseToken: { type: String, required: true },
    orderId: { type: String },
    type: { type: String, enum: ['PRODUCT', 'SUBSCRIPTION'], required: true },
    state: { type: String, required: true },
    valid: { type: Boolean, required: true },
    acknowledged: { type: Boolean, default: false },
    consumed: { type: Boolean, default: false },
    expiryTime: { type: Number },
  },
  { timestamps: true }
);

// Chống trùng hóa đơn theo từng game & tối ưu truy vấn lịch sử
PurchaseSchema.index({ projectId: 1, purchaseToken: 1 }, { unique: true });
PurchaseSchema.index({ projectId: 1, userId: 1, createdAt: -1 });

export const PurchaseModel = mongoose.model<IPurchase>('Purchase', PurchaseSchema);