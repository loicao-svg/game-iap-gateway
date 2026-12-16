import mongoose, { Schema, Document } from 'mongoose';

export interface IPurchase extends Document {
  userId: string;
  orderId: string | null;
  purchaseToken: string;
  packageName: string;
  productId: string | null;
  type: 'PRODUCT' | 'SUBSCRIPTION';
  state: string;
  valid: boolean;
  acknowledged: boolean;
  consumed: boolean;
  expiryTime: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const purchaseSchema = new Schema<IPurchase>(
  {
    userId: { type: String, required: true, index: true },
    orderId: { type: String, unique: true, sparse: true, default: null },
    purchaseToken: { type: String, required: true, unique: true },
    packageName: { type: String, required: true },
    productId: { type: String, default: null },
    type: { type: String, enum: ['PRODUCT', 'SUBSCRIPTION'], required: true },
    state: { type: String, required: true },
    valid: { type: Boolean, required: true },
    acknowledged: { type: Boolean, default: false },
    consumed: { type: Boolean, default: false },
    expiryTime: { type: Date, default: null },
  },
  {
    timestamps: true,
  }
);

export const PurchaseModel = mongoose.model<IPurchase>('Purchase', purchaseSchema, 'iap_gateway_purchases');