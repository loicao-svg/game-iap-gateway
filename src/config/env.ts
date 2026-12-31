import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().default(3000),
  MONGODB_URI: z.string().min(1, 'Thiếu MONGODB_URI'),
  ADMIN_API_SECRET: z.string().min(1, 'Thiếu ADMIN_API_SECRET'),
  MOCK_SECRET_MANAGER: z.string().optional().default('false'),
  MOCK_GOOGLE_VERIFY: z.string().optional().default('false'),
  MOCK_APPLE_VERIFY: z.string().optional().default('false'),
  GCP_PROJECT_ID: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Lỗi cấu hình biến môi trường (.env):', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;