import express from 'express';
import { env } from './config/env';
import { connectDatabase } from './config/database';
import { GooglePlayService } from './services/googlePlay.service';
import { createPurchaseRouter } from './routes/purchase.route';

async function bootstrap() {
  await connectDatabase();

const app = express();
app.use(express.json());

const googlePlayService = new GooglePlayService(env.GOOGLE_KEY_FILE);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'game-iap-gateway', database: 'connected' });
});

app.use('/api/v1/purchases', createPurchaseRouter(googlePlayService));

app.listen(env.PORT, () => {
  console.log(`Server đang chạy tại http://localhost:${env.PORT}`);
});
}
 bootstrap();