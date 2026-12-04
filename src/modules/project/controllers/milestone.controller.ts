import { NextRequest, NextResponse } from 'next/server';
import { MilestoneService } from '../services/milestone.service';
import { ProjectService } from '../services/project.service';
import { RbacService } from '../../rbac/services/rbac.service';
import { isManagementRole } from '../../rbac/utils/accessGuard';

export class MilestoneController {
  private milestoneService = new MilestoneService();
  private projectService = new ProjectService();
  private rbacService = new RbacService();

  private getCompanyId(user: any, searchParams?: URLSearchParams): string | undefined {
    if (user?.role === 'Super Admin') {
      return searchParams?.get('companyId') || undefined;
    }
    return user?.companyId || undefined;
  }

  async getMilestones(req: NextRequest, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const projectId = searchParams.get('projectId') || undefined;
      const companyId = this.getCompanyId(user, searchParams);

      if ((user?.role || '').trim() === 'Client') {
        const allowedProjects = await this.projectService.getAllProjects(companyId, user);
        const allowedKeys = new Set<string>();
        for (const p of allowedProjects) {
          if (p.id) allowedKeys.add(String(p.id).trim().toLowerCase());
          if (p.projectCode) allowedKeys.add(String(p.projectCode).trim().toLowerCase());
        }

        if (projectId && projectId !== 'ALL') {
          if (!allowedKeys.has(projectId.trim().toLowerCase())) {
            return NextResponse.json({ success: false, message: 'Access Denied: You do not have access to this project milestones.' }, { status: 403 });
          }
          const milestones = await this.milestoneService.getMilestones(projectId, companyId);
          return NextResponse.json({ success: true, data: milestones });
        }

        if (allowedProjects.length === 0) {
          return NextResponse.json({ success: true, data: [] });
        }

        const collected: any[] = [];
        const seenIds = new Set<string>();
        for (const p of allowedProjects) {
          const list = await this.milestoneService.getMilestones(p.id, p.companyId || companyId);
          for (const m of list) {
            if (!seenIds.has(m.id)) {
              seenIds.add(m.id);
              collected.push(m);
            }
          }
        }
        return NextResponse.json({ success: true, data: collected });
      }

      const milestones = await this.milestoneService.getMilestones(projectId, companyId);
      return NextResponse.json({ success: true, data: milestones });
    } catch (err: any) {
      console.error('[MilestoneController] getMilestones error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createMilestone(req: NextRequest, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot create milestones.' }, { status: 403 });
      }
      if (!isManagementRole(user?.role)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Only Administrators or Project Managers can create milestones.' }, { status: 403 });
      }
      const canCreate = await this.rbacService.checkUserPermission(user, 'Create');
      if (!canCreate) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to create milestones.' }, { status: 403 });
      }

      const body = await req.json();
      const companyId = user?.role === 'Super Admin'
        ? (body.companyId || user?.companyId)
        : user?.companyId;

      const created = await this.milestoneService.createMilestone({
        ...body,
        companyId
      });
      return NextResponse.json({ success: true, data: created, message: 'Milestone created successfully.' });
    } catch (err: any) {
      console.error('[MilestoneController] createMilestone error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async updateMilestone(req: NextRequest, milestoneId: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot modify or overwrite Admin-created milestones.' }, { status: 403 });
      }
      if (!isManagementRole(user?.role)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Employees cannot modify or overwrite Admin-created milestones.' }, { status: 403 });
      }
      const canUpdate = await this.rbacService.checkUserPermission(user, 'Update');
      if (!canUpdate) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to modify milestones.' }, { status: 403 });
      }

      const body = await req.json();
      const updated = await this.milestoneService.updateMilestone(milestoneId, body);
      return NextResponse.json({ success: true, data: updated, message: 'Milestone updated successfully.' });
    } catch (err: any) {
      console.error('[MilestoneController] updateMilestone error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async deleteMilestone(req: NextRequest, milestoneId: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot delete milestones.' }, { status: 403 });
      }
      if (!isManagementRole(user?.role)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Employees cannot delete Admin-created milestones.' }, { status: 403 });
      }
      const canDelete = await this.rbacService.checkUserPermission(user, 'Delete');
      if (!canDelete) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to delete milestones.' }, { status: 403 });
      }

      const ok = await this.milestoneService.deleteMilestone(milestoneId);
      if (!ok) {
        return NextResponse.json({ success: false, message: 'Milestone not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: 'Milestone deleted successfully.' });
    } catch (err: any) {
      console.error('[MilestoneController] deleteMilestone error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }
}
