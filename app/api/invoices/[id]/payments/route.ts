import { NextRequest, NextResponse } from 'next/server';
import { authMiddleware } from '../../../../../src/modules/auth/middlewares/auth.middleware';
import { InvoiceService } from '../../../../../src/modules/billing/services/invoice.service';
import { RbacService } from '../../../../../src/modules/rbac/services/rbac.service';
import { authorizeRbacAction, isSuperAdminRole } from '../../../../../src/modules/rbac/utils/accessGuard';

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

      return NextResponse.json({
        success: true,
        data: invoice.transactions || []
      }, { status: 200 });
    } catch (error: any) {
      return NextResponse.json({ success: false, message: error.message || 'Failed to fetch payment history.' }, { status: 500 });
    }
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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
      const result = await invoiceService.recordPayment(existing.id, {
        amount: body.amount,
        paymentDate: body.paymentDate,
        paymentMethod: body.paymentMethod,
        referenceNumber: body.referenceNumber,
        notes: body.notes,
        recordedBy: user?.name || user?.email || user?.userId
      });

      if (!result) {
        return NextResponse.json({ success: false, message: 'Invoice record not found.' }, { status: 404 });
      }

      return NextResponse.json({
        success: true,
        data: result.invoice,
        transaction: result.transaction,
        message: 'Payment recorded and status updated successfully.'
      }, { status: 200 });
    } catch (error: any) {
      const isValidation = /greater than zero|exceeds|already fully paid|negative/i.test(error?.message || '');
      return NextResponse.json({
        success: false,
        message: error.message || 'Failed to record payment.'
      }, { status: isValidation ? 400 : 500 });
    }
  });
}
