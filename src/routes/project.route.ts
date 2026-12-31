import { Router } from 'express';
import { z } from 'zod';
import { authAdminMiddleware } from '../middlewares/authAdmin.middleware';
import { ProjectModel } from '../models/project.model';
import { generateApiKey } from '../utils/apiKey.util';
import { secretManagerService } from '../services/secretManager.service';

const router = Router();
router.use(authAdminMiddleware);

const productSchema = z.object({
  productId: z.string().min(1),
  type: z.enum(['PRODUCT', 'SUBSCRIPTION']),
  isConsumable: z.boolean().default(true),
});

const serviceAccountSchema = z
  .object({
    client_email: z.string().email(),
    private_key: z.string().min(1),
  })
  .passthrough();

const createProjectSchema = z.object({
  projectId: z.string().min(2),
  name: z.string().min(1),
  packageName: z.string().min(1),
  serviceAccountJson: serviceAccountSchema,
  products: z.array(productSchema).default([]),
});

// 1. Thêm dự án mới
router.post('/', async (req, res) => {
  const parsed = createProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Dữ liệu dự án không hợp lệ', details: parsed.error.flatten() });
  }

  const { projectId, name, packageName, serviceAccountJson, products } = parsed.data;

  try {
    // Chặn trùng TRƯỚC khi ghi secret vào Secret Manager / .mock-vault.json
    const existing = await ProjectModel.findOne({ projectId });
    if (existing) {
      return res.status(409).json({ error: 'projectId đã tồn tại' });
    }

    const secretRef = await secretManagerService.createOrUpdateSecret(projectId, serviceAccountJson);
    const { rawApiKey, apiKeyHash } = generateApiKey();

    await ProjectModel.create({
      projectId,
      name,
      packageName,
      apiKeyHash,
      secretRef,
      products,
      status: 'ACTIVE',
    });

    return res.status(201).json({
      projectId,
      apiKey: rawApiKey,
      message: 'Tạo dự án thành công. Hãy lưu lại apiKey vì hệ thống không lưu key gốc.',
    });
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'projectId đã tồn tại' });
    }
    console.error('[CreateProjectError]', error?.message || error);
    return res.status(500).json({ error: 'Lỗi khi tạo dự án' });
  }
});

// 2. Sửa cấu hình / Đổi Google Key / Xoay API Key
router.put('/:projectId', async (req, res) => {
  const { projectId } = req.params;
  const { name, packageName, products, serviceAccountJson, rotateApiKey, status } = req.body;

  try {
    const project = await ProjectModel.findOne({ projectId });
    if (!project) return res.status(404).json({ error: 'Không tìm thấy dự án' });

    if (serviceAccountJson) {
      const validSa = serviceAccountSchema.parse(serviceAccountJson);
      project.secretRef = await secretManagerService.createOrUpdateSecret(projectId, validSa);
    }

    let newRawApiKey: string | undefined;
    if (rotateApiKey) {
      const generated = generateApiKey();
      newRawApiKey = generated.rawApiKey;
      project.apiKeyHash = generated.apiKeyHash;
    }

    if (name) project.name = name;
    if (packageName) project.packageName = packageName;
    if (products) project.products = z.array(productSchema).parse(products);
    if (status === 'ACTIVE' || status === 'INACTIVE') project.status = status;

    await project.save();

    return res.status(200).json({
      message: 'Cập nhật dự án thành công (có hiệu lực ngay)',
      ...(newRawApiKey ? { apiKey: newRawApiKey } : {}),
    });
  } catch (error: any) {
    console.error('[UpdateProjectError]', error?.message || error);
    return res.status(400).json({ error: 'Cập nhật thất bại', detail: error?.message });
  }
});

// 3. Khóa dự án & xóa secret
router.delete('/:projectId', async (req, res) => {
  try {
    const project = await ProjectModel.findOne({ projectId: req.params.projectId });
    if (!project) return res.status(404).json({ error: 'Không tìm thấy dự án' });

    await secretManagerService.deleteSecret(project.secretRef);
    project.status = 'INACTIVE';
    await project.save();

    return res.status(200).json({ message: 'Đã khóa dự án và xóa secret thành công' });
  } catch (error: any) {
    console.error('[DeleteProjectError]', error?.message || error);
    return res.status(500).json({ error: 'Lỗi khi xóa dự án' });
  }
});

export default router;