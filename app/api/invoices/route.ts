import { NextRequest, NextResponse } from 'next/server';
import { authMiddleware } from '../../../src/modules/auth/middlewares/auth.middleware';
import { InvoiceService } from '../../../src/modules/billing/services/invoice.service';
import { RbacService } from '../../../src/modules/rbac/services/rbac.service';
import { authorizeRbacAction, isSuperAdminRole } from '../../../src/modules/rbac/utils/accessGuard';

const invoiceService = new InvoiceService();
const rbacService = new RbacService();
const INVOICE_ALLOWED_ROLES = ['Super Admin', 'Super Administrator', 'Company', 'Admin', 'Branch', 'Project Manager', 'Accountant', 'Management'];

function resolveCompanyId(user: any): string | undefined {
  if (isSuperAdminRole(user?.role)) return undefined;
  return user?.companyId || user?.id;
}

export async function GET(req: NextRequest) {
  return await authMiddleware(req, async (user: any) => {
    try {
      const denied = await authorizeRbacAction(rbacService, user, 'Read', {
        blockClient: true,
        allowedRoles: INVOICE_ALLOWED_ROLES,
      });
      if (denied) return denied;

      const { searchParams } = new URL(req.url);
      const statusFilter = searchParams.get('status') || undefined;
      const pendingOnly = searchParams.get('pendingOnly') === 'true';
      const companyId = isSuperAdminRole(user?.role)
        ? (searchParams.get('companyId') || undefined)
        : resolveCompanyId(user);
      const branchId = user.branchId;

      await invoiceService.ensureSeeded();

      let invoices = await invoiceService.getAllInvoices(companyId, branchId);
      const analytics = await invoiceService.getRevenueAnalytics(companyId, branchId);

      if (pendingOnly) {
        invoices = invoices.filter((inv: any) =>
          inv.status === 'Pending' || inv.status === 'Partially Paid' || inv.status === 'Overdue'
        );
      } else if (statusFilter && statusFilter !== 'ALL') {
        invoices = invoices.filter((inv: any) => inv.status === statusFilter);
      }

      return NextResponse.json({
        success: true,
        data: invoices,
        analytics
      }, { status: 200 });
    } catch (error: any) {
      console.error('Error fetching invoices:', error);
      return NextResponse.json({
        success: false,
        message: error.message || 'Failed to fetch invoices.'
      }, { status: 500 });
    }
  });
}

export async function POST(req: NextRequest) {
  return await authMiddleware(req, async (user: any) => {
    try {
      const denied = await authorizeRbacAction(rbacService, user, 'Create', {
        blockClient: true,
        allowedRoles: INVOICE_ALLOWED_ROLES,
      });
      if (denied) return denied;

      const body = await req.json();
      const companyId = resolveCompanyId(user);
      const invoice = await invoiceService.createInvoice({
        ...body,
        companyId: isSuperAdminRole(user?.role) ? (body.companyId || 'COM-001') : companyId,
        branchId: body.branchId || user.branchId
      }, user?.name || user?.email || user?.userId);

      return NextResponse.json({
        success: true,
        data: invoice,
        message: 'Payment schedule / invoice created successfully.'
      }, { status: 201 });
    } catch (error: any) {
      console.error('Error creating invoice:', error);
      const isValidation = /required|negative|exceed|greater than/i.test(error?.message || '');
      return NextResponse.json({
        success: false,
        message: error.message || 'Failed to create invoice.'
      }, { status: isValidation ? 400 : 500 });
    }
  });
}
