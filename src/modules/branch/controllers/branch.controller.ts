import { NextRequest, NextResponse } from 'next/server';
import { BranchService } from '../services/branch.service';
import { RbacService } from '../../rbac/services/rbac.service';
import { authorizeRbacAction } from '../../rbac/utils/accessGuard';

export class BranchController {
  private branchService: BranchService;
  private rbacService: RbacService;

  constructor() {
    this.branchService = new BranchService();
    this.rbacService = new RbacService();
  }

  async getAll(req: NextRequest, user: any): Promise<NextResponse> {
    try {
      const denied = await authorizeRbacAction(this.rbacService, user, 'Read', {
        blockClient: true,
      });
      if (denied) return denied;

      const { searchParams } = new URL(req.url);
      const queryCompanyId = searchParams.get('companyId');

      if (user?.role === 'Super Admin') {
        if (queryCompanyId) {
          const branches = await this.branchService.getBranches(queryCompanyId);
          return NextResponse.json(branches, { status: 200 });
        }
        const branches = await this.branchService.getAllBranches();
        return NextResponse.json(branches, { status: 200 });
      }

      const companyId = user?.companyId || (user?.role === 'Company' ? user?.userId : user?.companyId);
      if (!companyId) {
        return NextResponse.json({ message: 'Company Identification is missing.' }, { status: 400 });
      }

      const branches = await this.branchService.getBranches(companyId);
      return NextResponse.json(branches, { status: 200 });
    } catch (error: any) {
      console.error('Error in BranchController.getAll:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to fetch branches.' },
        { status: 500 }
      );
    }
  }

  async register(req: NextRequest, user: any): Promise<NextResponse> {
    try {
      const denied = await authorizeRbacAction(this.rbacService, user, 'Create', {
        adminOnly: true,
        message: 'Forbidden: Only Administrators can register branches.'
      });
      if (denied) return denied;

      const body = await req.json();
      const targetCompanyId = (user?.role === 'Super Admin' && body.companyId)
        ? body.companyId
        : (user?.companyId || (user?.role === 'Company' ? user?.userId : 'COM-001'));

      if (!targetCompanyId) {
        return NextResponse.json({ message: 'Company Identification is missing.' }, { status: 400 });
      }

      const branch = await this.branchService.addBranch(targetCompanyId, body);
      return NextResponse.json(branch, { status: 201 });
    } catch (error: any) {
      console.error('Error in BranchController.register:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to register branch.' },
        { status: 400 }
      );
    }
  }

  async update(req: NextRequest, user: any): Promise<NextResponse> {
    try {
      const denied = await authorizeRbacAction(this.rbacService, user, 'Update', {
        adminOnly: true,
        message: 'Forbidden: Only Administrators can update branches.'
      });
      if (denied) return denied;

      const body = await req.json();
      const { branchId, ...updateData } = body;

      if (!branchId) {
        return NextResponse.json(
          { message: 'Branch ID (branchId) is required for update.' },
          { status: 400 }
        );
      }

      const companyId = user?.companyId || (user?.role === 'Company' ? user?.userId : user?.companyId) || updateData.companyId;
      const branch = await this.branchService.updateBranch(branchId, companyId, updateData);
      return NextResponse.json(branch, { status: 200 });
    } catch (error: any) {
      console.error('Error in BranchController.update:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to update branch.' },
        { status: 400 }
      );
    }
  }

  async delete(req: NextRequest, user: any): Promise<NextResponse> {
    try {
      const denied = await authorizeRbacAction(this.rbacService, user, 'Delete', {
        adminOnly: true,
        message: 'Forbidden: Only Administrators can delete branches.'
      });
      if (denied) return denied;

      const { searchParams } = new URL(req.url);
      const branchId = searchParams.get('branchId');

      if (!branchId) {
        return NextResponse.json(
          { message: 'Branch ID (branchId) is required for deletion.' },
          { status: 400 }
        );
      }

      let deleted = false;
      if (user?.role === 'Super Admin') {
        deleted = await this.branchService.deleteBranch(branchId);
      } else {
        const companyId = user?.companyId || (user?.role === 'Company' ? user?.userId : user?.companyId);
        if (!companyId) {
          return NextResponse.json({ message: 'Company Identification is missing.' }, { status: 400 });
        }
        deleted = await this.branchService.deleteBranch(branchId, companyId);
      }

      if (!deleted) {
        return NextResponse.json(
          { message: 'Branch not found or already deleted.' },
          { status: 404 }
        );
      }

      return NextResponse.json({ message: 'Branch deleted successfully.' }, { status: 200 });
    } catch (error: any) {
      console.error('Error in BranchController.delete:', error.message);
      return NextResponse.json(
        { message: error.message || 'Failed to delete branch.' },
        { status: 500 }
      );
    }
  }

  async checkPassword(req: NextRequest, user: any): Promise<NextResponse> {
    try {
      const denied = await authorizeRbacAction(this.rbacService, user, 'Update', {
        adminOnly: true,
        message: 'Forbidden: Only Administrators can verify branch credentials.'
      });
      if (denied) return denied;

      const companyId = user.companyId || user.userId;
      if (!companyId) {
        return NextResponse.json({ message: 'Company Identification is missing.' }, { status: 400 });
      }

      const body = await req.json();
      const { branchId, password } = body;
      if (!branchId || !password) {
        return NextResponse.json({ isSame: false }, { status: 200 });
      }

      const isSame = await this.branchService.isExistingPassword(branchId, companyId, password);
      return NextResponse.json({ isSame }, { status: 200 });
    } catch (error: any) {
      console.error('Error in BranchController.checkPassword:', error.message);
      return NextResponse.json({ isSame: false }, { status: 200 });
    }
  }
}
