import { Request, Response, NextFunction } from 'express';

export function authAdminMiddleware(req: Request, res: Response, next: NextFunction) {
  const adminSecret = req.header('x-admin-secret');
  if (!adminSecret || adminSecret !== process.env.ADMIN_API_SECRET) {
    return res.status(403).json({ error: 'Không có quyền quản trị dự án' });
  }
  return next();
}
