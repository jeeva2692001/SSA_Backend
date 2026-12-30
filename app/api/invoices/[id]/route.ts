import { NextRequest, NextResponse } from 'next/server';
import { authMiddleware } from '../../../../src/modules/auth/middlewares/auth.middleware';
import { InvoiceService } from '../../../../src/modules/billing/services/invoice.service';
import { RbacService } from '../../../../src/modules/rbac/services/rbac.service';
import { authorizeRbacAction, isSuperAdminRole } from '../../../../src/modules/rbac/utils/accessGuard';

const invoiceService = new InvoiceService();
const rbacService = new RbacService();
const INVOICE_ALLOWED_ROLES = ['Super Admin', 'Super Administrator', 'Company', 'Admin', 'Branch', 'Project Manager', 'Accountant', 'Management'];

function canAccessInvoiceCompany(user: any, invoiceCompanyId?: string | null): boolean {
  if (isSuperAdminRole(user?.role)) return true;
  const userCompanyId = user?.companyId || user?.id;
  if (!invoiceCompanyId || !userCompanyId) return true;
  return invoiceCompanyId === userCompanyId;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return await authMiddleware(req, async (user: any) => {
    try {
      const denied = await authorizeRbacAction(rbacService, user, 'Read', {
        blockClient: true,
        allowedRoles: INVOICE_ALLOWED_ROLES,
      });
      if (denied) return denied;

      const { id } = await params;
      const invoice = await invoiceService.getInvoiceById(id);
      if (!invoice) {
        return NextResponse.json({ success: false, message: 'Invoice record not found.' }, { status: 404 });
      }
      if (!canAccessInvoiceCompany(user, invoice.companyId)) {
        return NextResponse.json({ success: false, message: 'Forbidden: Invoice belongs to another company.' }, { status: 403 });
      }

      return NextResponse.json({ success: true, data: invoice }, { status: 200 });
    } catch (error: any) {
      return NextResponse.json({ success: false, message: error.message || 'Failed to load invoice.' }, { status: 500 });
    }
  });
}

async function handleUpdate(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return await authMiddleware(req, async (user: any) => {
    try {
      const denied = await authorizeRbacAction(rbacService, user, 'Update', {
        blockClient: true,
        allowedRoles: INVOICE_ALLOWED_ROLES,
      });
      if (denied) return denied;

      const { id } = await params;
      const existing = await invoiceService.getInvoiceById(id);
      if (!existing) {
        return NextResponse.json({ success: false, message: 'Invoice record not found.' }, { status: 404 });
      }
      if (!canAccessInvoiceCompany(user, existing.companyId)) {
        return NextResponse.json({ success: false, message: 'Forbidden: Invoice belongs to another company.' }, { status: 403 });
      }

      const body = await req.json();
      const updated = await invoiceService.updateInvoice(existing.id, body);
      return NextResponse.json({
        success: true,
        data: updated,
        message: 'Payment details updated successfully.'
      }, { status: 200 });
    } catch (error: any) {
      const isValidation = /cannot|negative|exceed|greater than|empty/i.test(error?.message || '');
      return NextResponse.json({
        success: false,
        message: error.message || 'Failed to update payment details.'
      }, { status: isValidation ? 400 : 500 });
    }
  });
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handleUpdate(req, ctx);
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handleUpdate(req, ctx);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return await authMiddleware(req, async (user: any) => {
    try {
      const denied = await authorizeRbacAction(rbacService, user, 'Delete', {
        blockClient: true,
        adminOnly: true,
        message: 'Forbidden: Only Administrators can delete invoice/payment records.'
      });
      if (denied) return denied;

      const { id } = await params;
      const existing = await invoiceService.getInvoiceById(id);
      if (!existing) {
        return NextResponse.json({ success: false, message: 'Invoice record not found.' }, { status: 404 });
      }
      if (!canAccessInvoiceCompany(user, existing.companyId)) {
        return NextResponse.json({ success: false, message: 'Forbidden: Invoice belongs to another company.' }, { status: 403 });
      }

      const deleted = await invoiceService.deleteInvoice(existing.id);
      return NextResponse.json({
        success: deleted,
        message: deleted ? 'Payment record deleted successfully.' : 'Failed to delete payment record.'
      }, { status: 200 });
    } catch (error: any) {
      return NextResponse.json({ success: false, message: error.message || 'Failed to delete invoice.' }, { status: 500 });
    }
  });
}
