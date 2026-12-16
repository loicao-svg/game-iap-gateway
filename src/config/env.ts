import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().default(3000),
  GOOGLE_KEY_FILE: z.string().min(1, 'Thiếu GOOGLE_KEY_FILE trong .env'),
  DEFAULT_PACKAGE_NAME: z.string().min(1, 'Thiếu DEFAULT_PACKAGE_NAME trong .env'),
  MONGODB_URI: z.string().min(1, 'Thiếu MONGODB_URI trong .env'),
  MOCK_GOOGLE_VERIFY: z
      .string()
      .optional()
      .transform((val) => val === 'true'),
});

export const env = envSchema.parse(process.env);