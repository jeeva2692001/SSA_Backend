import { NextRequest } from 'next/server';
import { CompanyController } from '../../../src/modules/company';
import { authMiddleware } from '../../../src/modules/auth/middlewares/auth.middleware';

const companyController = new CompanyController();

export async function GET(req: NextRequest) {
  return await authMiddleware(req, async (user: any) => {
    return await companyController.getAll(req, user);
  });
}

export async function POST(req: NextRequest) {
  return await authMiddleware(req, async (user: any) => {
    return await companyController.register(req, user);
  });
}

export async function PUT(req: NextRequest) {
  return await authMiddleware(req, async (user: any) => {
    return await companyController.update(req, user);
  });
}

export async function PATCH(req: NextRequest) {
  return await authMiddleware(req, async (user: any) => {
    return await companyController.update(req, user);
  });
}

export async function DELETE(req: NextRequest) {
  return await authMiddleware(req, async (user: any) => {
    return await companyController.delete(req, user);
  });
}
