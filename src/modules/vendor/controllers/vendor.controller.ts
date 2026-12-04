import { NextRequest, NextResponse } from 'next/server';
import { VendorService } from '../services/vendor.service';
import { RbacService } from '../../rbac/services/rbac.service';
import { authorizeRbacAction, isAdminRole, isAdminCreatorLabel } from '../../rbac/utils/accessGuard';

export class VendorController {
  private vendorService: VendorService;
  private rbacService: RbacService;

  constructor() {
    this.vendorService = new VendorService();
    this.rbacService = new RbacService();
  }

  async getAllVendors(req: NextRequest, user: any) {
    try {
      const denied = await authorizeRbacAction(this.rbacService, user, 'Read', {
        blockClient: true,
      });
      if (denied) return denied;

      const { searchParams } = new URL(req.url);
      const search = searchParams.get('search') || undefined;
      const category = searchParams.get('category') || undefined;
      const approvalStatus = searchParams.get('status') || searchParams.get('approvalStatus') || undefined;

      const vendors = await this.vendorService.getAllVendors(
        {
          companyId: user?.companyId || 'COM-001',
          branchId: user?.branchId || null,
          role: user?.role
        },
        { search, category, approvalStatus }
      );

      return NextResponse.json({ success: true, data: vendors }, { status: 200 });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async getVendorById(_req: NextRequest, id: string, user?: any) {
    try {
      const denied = await authorizeRbacAction(this.rbacService, user, 'Read', {
        blockClient: true,
      });
      if (denied) return denied;

      const companyId = user?.role === 'Super Admin' ? undefined : (user?.companyId || user?.userId);
      const vendor = await this.vendorService.getVendorById(id, companyId);
      if (!vendor) {
        return NextResponse.json({ success: false, message: 'Vendor not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, data: vendor }, { status: 200 });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createVendor(req: NextRequest, user: any) {
    try {
      const denied = await authorizeRbacAction(this.rbacService, user, 'Create', {
        blockClient: true,
      });
      if (denied) return denied;

      const body = await req.json();
      const vendor = await this.vendorService.createVendor(body, {
        companyId: user?.companyId || user?.userId || 'COM-001',
        branchId: user?.branchId || null,
        userId: user?.userId,
        name: user?.name || user?.contactPerson || user?.email,
        role: user?.role
      });
      return NextResponse.json({
        success: true,
        data: vendor,
        message: vendor.approvalStatus === 'Approved'
          ? `Vendor "${vendor.vendorName}" registered and approved directly with code ${vendor.vendorCode}.`
          : `Vendor "${vendor.vendorName}" submitted for Admin approval with code ${vendor.vendorCode}.`
      }, { status: 201 });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 400 });
    }
  }

  async updateVendor(req: NextRequest, id: string, user: any) {
    try {
      const denied = await authorizeRbacAction(this.rbacService, user, 'Update', {
        blockClient: true,
      });
      if (denied) return denied;

      const scopeCompanyId = user?.role === 'Super Admin' ? undefined : (user?.companyId || user?.userId);
      const existing = await this.vendorService.getVendorById(id, scopeCompanyId);
      if (!existing) {
        return NextResponse.json({ success: false, message: 'Vendor not found.' }, { status: 404 });
      }

      if (
        !isAdminRole(user?.role) &&
        (existing.approvalStatus === 'Approved' ||
          isAdminCreatorLabel((existing as any).submittedBy) ||
          isAdminCreatorLabel((existing as any).approvedBy))
      ) {
        return NextResponse.json(
          { success: false, message: 'Forbidden: Employees cannot edit or overwrite Admin-approved or Admin-created vendor records.' },
          { status: 403 }
        );
      }

      const body = await req.json();
      const vendor = await this.vendorService.updateVendor(id, body, {
        companyId: user?.companyId,
        role: user?.role
      });
      if (!vendor) {
        return NextResponse.json({ success: false, message: 'Vendor not found.' }, { status: 404 });
      }
      return NextResponse.json({
        success: true,
        data: vendor,
        message: 'Vendor profile updated successfully.'
      }, { status: 200 });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 400 });
    }
  }

  async updateApprovalStatus(req: NextRequest, id: string, user: any) {
    try {
      const isAuthorizedApprover =
        ['Super Admin', 'Super Administrator', 'Company', 'Admin', 'Branch'].includes(user?.role || '') ||
        (await this.rbacService.checkUserPermission(user, 'Approve'));

      if (!isAuthorizedApprover) {
        return NextResponse.json(
          { success: false, message: 'Forbidden: Admin approval permission is required to approve or reject vendors.' },
          { status: 403 }
        );
      }

      const body = await req.json();
      const { status, rejectionReason } = body;
      if (!status) {
        return NextResponse.json({ success: false, message: 'Approval status is required.' }, { status: 400 });
      }

      const companyId = user?.role === 'Super Admin' ? undefined : (user?.companyId || user?.userId);
      const updated = await this.vendorService.updateApprovalStatus(id, status, {
        approvedBy: user?.name || user?.contactPerson || user?.email || 'Admin',
        rejectionReason,
        companyId
      });

      return NextResponse.json({
        success: true,
        data: updated,
        message: `Vendor status updated to "${status}".`
      }, { status: 200 });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 400 });
    }
  }

  async deleteVendor(_req: NextRequest, id: string, user: any) {
    try {
      const denied = await authorizeRbacAction(this.rbacService, user, 'Delete', {
        blockClient: true,
        adminOnly: true,
        message: 'Forbidden: Only Administrators can delete vendor records.'
      });
      if (denied) return denied;

      const companyId = user?.role === 'Super Admin' ? undefined : (user?.companyId || user?.userId);
      const success = await this.vendorService.deleteVendor(id, companyId);
      if (!success) {
        return NextResponse.json({ success: false, message: 'Vendor not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: 'Vendor deleted successfully.' }, { status: 200 });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }
}
