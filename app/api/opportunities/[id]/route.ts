import { NextRequest, NextResponse } from 'next/server';
import { authMiddleware } from '../../../../src/modules/auth/middlewares/auth.middleware';
import { OpportunityService } from '../../../../src/modules/lead/services/opportunity.service';
import { ClientRepository } from '../../../../src/modules/client/repositories/client.repository';
import { RbacService } from '../../../../src/modules/rbac/services/rbac.service';
import { authorizeRbacAction, isManagementRole, isAdminRole } from '../../../../src/modules/rbac/utils/accessGuard';

const opportunityService = new OpportunityService();
const clientRepo = new ClientRepository();
const rbacService = new RbacService();

function isCompanyAllowedForOpp(user: any, opp: any): boolean {
  const role = (user?.role || '').trim();
  if (role === 'Super Admin' || role === 'Super Administrator') return true;
  const userComp = String(user?.companyId || '').trim();
  const oppComp = String(opp?.companyId || '').trim();
  return Boolean(userComp && oppComp && userComp === oppComp);
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return await authMiddleware(req, async (user: any) => {
    try {
      const denied = await authorizeRbacAction(rbacService, user, 'Read', { blockClient: true });
      if (denied) return denied;

      const { id } = await params;
      const opp = await opportunityService.getById(id);
      if (!opp) {
        return NextResponse.json({ success: false, message: 'Opportunity not found' }, { status: 404 });
      }
      if (!isCompanyAllowedForOpp(user, opp)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Cannot view another company\'s opportunity.' }, { status: 403 });
      }
      return NextResponse.json({ success: true, data: opp }, { status: 200 });
    } catch (error: any) {
      return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }
  });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return await authMiddleware(req, async (user: any) => {
    try {
      const denied = await authorizeRbacAction(rbacService, user, 'Update', { blockClient: true });
      if (denied) return denied;

      const { id } = await params;
      const existing = await opportunityService.getById(id);
      if (existing && !isCompanyAllowedForOpp(user, existing)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Cannot modify another company\'s opportunity.' }, { status: 403 });
      }
      if (!isManagementRole(user?.role)) {
        if (existing && String((existing as any).assignedEmployeeId || '') !== String(user?.userId || user?.id || '')) {
          return NextResponse.json(
            { success: false, message: 'Forbidden: Employees cannot edit or overwrite Admin-managed opportunities.' },
            { status: 403 }
          );
        }
      }

      const body = await req.json();
      const userContext = user ? {
        companyId: user.companyId || (user.role === 'Super Admin' ? undefined : (user.role === 'Company' ? user.userId : undefined)),
        branchId: user.branchId || null,
        role: user.role
      } : undefined;

      const opp = await opportunityService.update(id, body, userContext);
      if (!opp) {
        return NextResponse.json({ success: false, message: 'Opportunity not found' }, { status: 404 });
      }

      let client = null;
      if (opp.clientId) {
        try {
          client = await clientRepo.findById(opp.clientId);
        } catch { }
      }
      if (!client && String(opp.stage || '').trim().toLowerCase() === 'won') {
        client = await opportunityService.ensureClientForLeadOrOpp(null, opp, userContext, true);
      }

      return NextResponse.json({ success: true, data: opp, client }, { status: 200 });
    } catch (error: any) {
      return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return await authMiddleware(req, async (user: any) => {
    try {
      const denied = await authorizeRbacAction(rbacService, user, 'Update', { blockClient: true });
      if (denied) return denied;

      const { id } = await params;
      const existing = await opportunityService.getById(id);
      if (existing && !isCompanyAllowedForOpp(user, existing)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Cannot modify another company\'s opportunity.' }, { status: 403 });
      }
      if (!isManagementRole(user?.role)) {
        if (existing && String((existing as any).assignedEmployeeId || '') !== String(user?.userId || user?.id || '')) {
          return NextResponse.json(
            { success: false, message: 'Forbidden: Employees cannot modify Admin-managed opportunity stages.' },
            { status: 403 }
          );
        }
      }

      const body = await req.json();
      const { stage, probability } = body;

      if (!stage) {
        return NextResponse.json({ success: false, message: 'Stage is required to progress opportunity' }, { status: 400 });
      }

      const userContext = user ? {
        companyId: user.companyId || (user.role === 'Super Admin' ? undefined : (user.role === 'Company' ? user.userId : undefined)),
        branchId: user.branchId || null,
        role: user.role
      } : undefined;

      const opp = await opportunityService.updateStage(id, stage, probability, userContext);
      if (!opp) {
        return NextResponse.json({ success: false, message: 'Opportunity not found' }, { status: 404 });
      }

      let client = null;
      if (opp.clientId) {
        try {
          client = await clientRepo.findById(opp.clientId);
        } catch { }
      }
      if (!client && String(opp.stage || '').trim().toLowerCase() === 'won') {
        client = await opportunityService.ensureClientForLeadOrOpp(null, opp, userContext, true);
      }

      return NextResponse.json({ success: true, data: opp, client }, { status: 200 });
    } catch (error: any) {
      return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }
  });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return await authMiddleware(req, async (user: any) => {
    try {
      const denied = await authorizeRbacAction(rbacService, user, 'Delete', {
        blockClient: true,
        adminOnly: true,
        message: 'Forbidden: Only Administrators can delete opportunities.'
      });
      if (denied) return denied;

      const { id } = await params;
      const existing = await opportunityService.getById(id);
      if (existing && !isCompanyAllowedForOpp(user, existing)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Cannot delete another company\'s opportunity.' }, { status: 403 });
      }
      const success = await opportunityService.delete(id);
      return NextResponse.json({ success }, { status: 200 });
    } catch (error: any) {
      return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }
  });
}
