import express from 'express';
import { env } from './config/env';
import { connectDatabase } from './config/database';
import purchaseRoutes from './routes/purchase.route';
import projectRoutes from './routes/project.route';

async function bootstrap() {
  await connectDatabase();

  const app = express();
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'game-iap-gateway', database: 'connected' });
  });

  app.use('/api/v1/purchases', purchaseRoutes);
  app.use('/api/v1/projects', projectRoutes);

  app.listen(Number(env.PORT), () => {
    console.log(`Server đang chạy tại http://localhost:${env.PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Lỗi khởi động server:', err);
  process.exit(1);
});