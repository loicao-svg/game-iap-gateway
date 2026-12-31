import { Request, Response, NextFunction } from 'express';
import { ProjectModel, IProject } from '../models/project.model';
import { hashApiKey } from '../utils/apiKey.util';

declare global {
  namespace Express {
    interface Request {
      project?: IProject;
    }
  }
}

export async function authProjectMiddleware(req: Request, res: Response, next: NextFunction) {
  try {
    const apiKey = req.header('x-api-key');
    if (!apiKey) {
      return res.status(401).json({ error: 'Thiếu header x-api-key' });
    }

    const apiKeyHash = hashApiKey(apiKey);
    const project = await ProjectModel.findOne({ apiKeyHash, status: 'ACTIVE' });

    if (!project) {
      return res.status(401).json({ error: 'API Key không hợp lệ hoặc dự án đã bị khóa' });
    }

    req.project = project;
    return next();
  } catch (error) {
    console.error('[AuthProjectError]', error);
    return res.status(500).json({ error: 'Lỗi xác thực dự án' });
  }
}