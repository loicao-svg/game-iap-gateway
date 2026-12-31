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

const appleCredentialsSchema = z.object({
  issuerId: z.string().min(1),
  keyId: z.string().min(1),
  privateKey: z.string().min(1),
});

const createProjectSchema = z
  .object({
    projectId: z.string().min(2),
    name: z.string().min(1),
    // Google (tùy chọn)
    packageName: z.string().min(1).optional(),
    serviceAccountJson: serviceAccountSchema.optional(),
    // Apple (tùy chọn)
    bundleId: z.string().min(1).optional(),
    appleCredentials: appleCredentialsSchema.optional(),
    appleEnvironment: z.enum(['PRODUCTION', 'SANDBOX']).default('PRODUCTION'),
    allowAppleSandboxFallback: z.boolean().default(true),
    products: z.array(productSchema).default([]),
  })
  .superRefine((data, ctx) => {
    const hasGoogle = Boolean(data.packageName || data.serviceAccountJson);
    const hasApple = Boolean(data.bundleId || data.appleCredentials);

    if (!hasGoogle && !hasApple) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Phải cung cấp ít nhất cấu hình Google (packageName + serviceAccountJson) hoặc Apple (bundleId + appleCredentials)',
      });
    }
    if (Boolean(data.packageName) !== Boolean(data.serviceAccountJson)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Cấu hình Google cần đủ cả packageName và serviceAccountJson',
      });
    }
    if (Boolean(data.bundleId) !== Boolean(data.appleCredentials)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Cấu hình Apple cần đủ cả bundleId và appleCredentials',
      });
    }
  });

// 1. Thêm dự án mới (hỗ trợ Google, Apple hoặc cả hai)
router.post('/', async (req, res) => {
  const parsed = createProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Dữ liệu dự án không hợp lệ', details: parsed.error.flatten() });
  }

  const {
    projectId,
    name,
    packageName,
    serviceAccountJson,
    bundleId,
    appleCredentials,
    appleEnvironment,
    allowAppleSandboxFallback,
    products,
  } = parsed.data;

  try {
    // Chặn trùng TRƯỚC khi ghi secret vào Secret Manager / .mock-vault.json
    const existing = await ProjectModel.findOne({ projectId });
    if (existing) {
      return res.status(409).json({ error: 'projectId đã tồn tại' });
    }

    let secretRef: string | undefined;
    if (serviceAccountJson) {
      secretRef = await secretManagerService.createOrUpdateSecret(projectId, serviceAccountJson);
    }

    let appleSecretRef: string | undefined;
    if (appleCredentials) {
      appleSecretRef = await secretManagerService.createOrUpdateAppleSecret(projectId, appleCredentials);
    }

    const { rawApiKey, apiKeyHash } = generateApiKey();

    await ProjectModel.create({
      projectId,
      name,
      packageName,
      secretRef,
      bundleId,
      appleSecretRef,
      appleEnvironment,
      allowAppleSandboxFallback,
      apiKeyHash,
      products,
      status: 'ACTIVE',
    });

    return res.status(201).json({
      projectId,
      apiKey: rawApiKey,
      platforms: {
        google: Boolean(secretRef),
        apple: Boolean(appleSecretRef),
      },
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

// 2. Sửa cấu hình / Thêm hoặc đổi Key Google & Apple / Xoay API Key
router.put('/:projectId', async (req, res) => {
  const { projectId } = req.params;
  const {
    name,
    packageName,
    serviceAccountJson,
    bundleId,
    appleCredentials,
    appleEnvironment,
    allowAppleSandboxFallback,
    products,
    rotateApiKey,
    status,
  } = req.body;

  try {
    const project = await ProjectModel.findOne({ projectId });
    if (!project) return res.status(404).json({ error: 'Không tìm thấy dự án' });

    if (serviceAccountJson) {
      const validSa = serviceAccountSchema.parse(serviceAccountJson);
      project.secretRef = await secretManagerService.createOrUpdateSecret(projectId, validSa);
    }

    if (appleCredentials) {
      const validApple = appleCredentialsSchema.parse(appleCredentials);
      project.appleSecretRef = await secretManagerService.createOrUpdateAppleSecret(projectId, validApple);
    }

    let newRawApiKey: string | undefined;
    if (rotateApiKey) {
      const generated = generateApiKey();
      newRawApiKey = generated.rawApiKey;
      project.apiKeyHash = generated.apiKeyHash;
    }

    if (name) project.name = name;
    if (packageName) project.packageName = packageName;
    if (bundleId) project.bundleId = bundleId;
    if (appleEnvironment === 'PRODUCTION' || appleEnvironment === 'SANDBOX') {
      project.appleEnvironment = appleEnvironment;
    }
    if (typeof allowAppleSandboxFallback === 'boolean') {
      project.allowAppleSandboxFallback = allowAppleSandboxFallback;
    }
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

// 3. Khóa dự án & xóa toàn bộ secret (cả Google và Apple nếu có)
router.delete('/:projectId', async (req, res) => {
  try {
    const project = await ProjectModel.findOne({ projectId: req.params.projectId });
    if (!project) return res.status(404).json({ error: 'Không tìm thấy dự án' });

    if (project.secretRef) {
      await secretManagerService.deleteSecret(project.secretRef);
    }
    if (project.appleSecretRef) {
      await secretManagerService.deleteSecret(project.appleSecretRef);
    }

    project.status = 'INACTIVE';
    await project.save();

    return res.status(200).json({ message: 'Đã khóa dự án và xóa secret thành công' });
  } catch (error: any) {
    console.error('[DeleteProjectError]', error?.message || error);
    return res.status(500).json({ error: 'Lỗi khi xóa dự án' });
  }
});

export default router;