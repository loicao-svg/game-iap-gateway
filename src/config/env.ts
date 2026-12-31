import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.string().default('3000'),
  MONGODB_URI: z.string().min(1, 'Thiếu MONGODB_URI'),
  ADMIN_API_SECRET: z.string().min(1, 'Thiếu ADMIN_API_SECRET'),

  // Chế độ Mock khi chạy local
  MOCK_SECRET_MANAGER: z.string().optional().default('false'),
  MOCK_GOOGLE_VERIFY: z.string().optional().default('false'),

  // Chỉ cần khi tắt MOCK_SECRET_MANAGER để nối GCP thật
  GCP_PROJECT_ID: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),
});

export const env = envSchema.parse(process.env);