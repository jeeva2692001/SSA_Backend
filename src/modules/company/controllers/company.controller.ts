import { NextRequest, NextResponse } from 'next/server';
import { CompanyService } from '../services/company.service';
import { RbacService } from '../../rbac/services/rbac.service';
import { authorizeRbacAction, isSuperAdminRole } from '../../rbac/utils/accessGuard';

export class CompanyController {
  private companyService: CompanyService;
  private rbacService: RbacService;

  constructor() {
    this.companyService = new CompanyService();
    this.rbacService = new RbacService();
  }

  async getAll(req: NextRequest, user?: any): Promise<NextResponse> {
    try {
      const denied = await authorizeRbacAction(this.rbacService, user, 'Read', {
        blockClient: true,
      });
      if (denied) return denied;

      const { searchParams } = new URL(req.url);
      const queryCompanyId = searchParams.get('companyId') || searchParams.get('id');

      // Non-Super Admin users may only read their own assigned company
      if (!isSuperAdminRole(user?.role)) {
        const targetCompanyId = user.companyId || (user.role === 'Company' ? user.userId : user.companyId) || user.id;
        if (targetCompanyId) {
          const company = await this.companyService.getCompanyById(targetCompanyId);
          return NextResponse.json(company ? [company] : [], { status: 200 });
        }
        return NextResponse.json([], { status: 200 });
      }

      if (queryCompanyId) {
        const company = await this.companyService.getCompanyById(queryCompanyId);
        return NextResponse.json(company ? [company] : [], { status: 200 });
      }

      const companies = await this.companyService.getAllCompanies();
      return NextResponse.json(companies, { status: 200 });
    } catch (error: any) {
      console.error('Error in CompanyController.getAll:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to fetch companies.' },
        { status: 500 }
      );
    }
  }

  async register(req: NextRequest, user?: any): Promise<NextResponse> {
    try {
      if (!user || !isSuperAdminRole(user.role)) {
        return NextResponse.json(
          { success: false, message: 'Forbidden: Only Super Administrators can register companies.' },
          { status: 403 }
        );
      }

      const body = await req.json();
      const origin = req.headers.get('origin')?.trim();
      const portalUrl = origin ? `${origin.replace(/\/$/, '')}/login` : undefined;
      const company = await this.companyService.registerCompany(body, portalUrl);
      return NextResponse.json(company, { status: 201 });
    } catch (error: any) {
      console.error('Error in CompanyController.register:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to register company.' },
        { status: 400 }
      );
    }
  }

  async update(req: NextRequest, currentUser?: any): Promise<NextResponse> {
    try {
      const denied = await authorizeRbacAction(this.rbacService, currentUser, 'Update', {
        adminOnly: true,
        message: 'Forbidden: Only Administrators can update company settings.'
      });
      if (denied) return denied;

      const body = await req.json();
      const { searchParams } = new URL(req.url);
      const queryId = searchParams.get('companyId') || searchParams.get('id');
      const requestedCompanyId = body.companyId || body.id || queryId;
      const ownCompanyId = currentUser?.companyId || (currentUser?.role === 'Company' ? currentUser.userId : undefined);
      const targetCompanyId = isSuperAdminRole(currentUser?.role)
        ? (requestedCompanyId || ownCompanyId)
        : ownCompanyId;

      if (!targetCompanyId) {
        return NextResponse.json(
          { message: 'Company ID (companyId or id) is required for update.' },
          { status: 400 }
        );
      }

      const { companyId, id, ...updateData } = body;
      const company = await this.companyService.updateCompany(targetCompanyId, updateData);
      return NextResponse.json(company, { status: 200 });
    } catch (error: any) {
      console.error('Error in CompanyController.update:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to update company.' },
        { status: 400 }
      );
    }
  }

  async delete(req: NextRequest, currentUser?: any): Promise<NextResponse> {
    try {
      if (!currentUser || !isSuperAdminRole(currentUser.role)) {
        return NextResponse.json(
          { success: false, message: 'Forbidden: Only Super Administrators can delete companies.' },
          { status: 403 }
        );
      }

      const { searchParams } = new URL(req.url);
      const companyId = searchParams.get('companyId') || searchParams.get('id');

      if (!companyId) {
        return NextResponse.json(
          { message: 'Company ID (companyId) is required for deletion.' },
          { status: 400 }
        );
      }

      const deleted = await this.companyService.deleteCompany(companyId);
      if (!deleted) {
        return NextResponse.json(
          { message: 'Company not found or already deleted.' },
          { status: 404 }
        );
      }

      return NextResponse.json({ message: 'Company deleted successfully.' }, { status: 200 });
    } catch (error: any) {
      console.error('Error in CompanyController.delete:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to delete company.' },
        { status: 500 }
      );
    }
  }
}
