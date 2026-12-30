import { NextRequest, NextResponse } from 'next/server';
import { TaskService } from '../services/task.service';
import { RbacService } from '../../rbac/services/rbac.service';
import { DepartmentRepository } from '../../company/repositories/department.repository';

const MANAGEMENT_ROLES = [
  'Super Admin',
  'Super Administrator',
  'Company',
  'Admin',
  'Branch',
  'Project Manager',
  'Manager',
];

function isManagementRole(role?: string): boolean {
  return MANAGEMENT_ROLES.includes((role || '').trim());
}

function isLeadOrManagementRole(role?: string): boolean {
  const clean = (role || '').trim();
  return isManagementRole(clean) || /lead|principal|chief/i.test(clean);
}

function isTaskAssignedToUser(task: any, user: any): boolean {
  if (!task || !user) return false;
  const userEmpId = (user.employeeId || '').trim().toLowerCase();
  const userName = (user.name || '').trim().toLowerCase();
  const taskEmpId = (task.assignedToId || '').trim().toLowerCase();
  const taskAssignee = (task.assignedTo || '').trim().toLowerCase();
  if (userEmpId && taskEmpId && userEmpId === taskEmpId) return true;
  if (userName && taskAssignee && userName === taskAssignee) return true;
  return false;
}

export class TaskController {
  private taskService: TaskService;
  private rbacService: RbacService;
  private departmentRepository: DepartmentRepository;

  constructor() {
    this.taskService = new TaskService();
    this.rbacService = new RbacService();
    this.departmentRepository = new DepartmentRepository();
  }

  private async isUserDepartmentHead(user: any): Promise<boolean> {
    try {
      const userName = (user?.name || '').trim().toLowerCase();
      if (!userName) return false;
      const depts = await this.departmentRepository.findAll(user?.companyId || undefined);
      return depts.some((d: any) =>
        String(d.head || '')
          .split(/[/,&]+/)
          .map((h: string) => h.trim().toLowerCase())
          .filter(Boolean)
          .includes(userName)
      );
    } catch {
      return false;
    }
  }

  async getAllTasks(req: NextRequest, user: any) {
    try {
      const canRead = await this.rbacService.checkUserPermission(user, 'Read');
      if (!canRead) {
        return NextResponse.json(
          { success: false, message: `Access Denied: Your role (${user?.role}) lacks Read permission for tasks.` },
          { status: 403 }
        );
      }

      const { searchParams } = new URL(req.url);
      const search = searchParams.get('search') || undefined;
      const projectCode = searchParams.get('projectCode') || undefined;
      const priority = searchParams.get('priority') || undefined;
      const status = searchParams.get('status') || undefined;
      const assignedToId = searchParams.get('assignedToId') || undefined;

      const branchId = user?.role === 'Branch' ? (user?.branchId || undefined) : (searchParams.get('branchId') || undefined);
      const isMgmt = isManagementRole(user?.role);
      const isDeptHead = await this.isUserDepartmentHead(user);
      const canViewAll = isMgmt || isDeptHead;

      const tasks = await this.taskService.getAllTasks(
        {
          companyId: user?.companyId || 'COM-001',
          branchId,
          role: user?.role
        },
        {
          search,
          projectCode,
          priority,
          status,
          assignedToId: canViewAll ? assignedToId : undefined,
          ownerScope: canViewAll ? undefined : { employeeId: user?.employeeId, name: user?.name }
        }
      );

      return NextResponse.json({ success: true, data: tasks }, { status: 200 });
    } catch (err: any) {
      console.error('[TaskController] getAllTasks error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async getTaskById(_req: NextRequest, id: string, user?: any) {
    try {
      if (user) {
        const canRead = await this.rbacService.checkUserPermission(user, 'Read');
        if (!canRead) {
          return NextResponse.json(
            { success: false, message: `Access Denied: Your role (${user?.role}) lacks Read permission for tasks.` },
            { status: 403 }
          );
        }
      }

      const task = await this.taskService.getTaskById(id);
      if (!task) {
        return NextResponse.json({ success: false, message: 'Task not found.' }, { status: 404 });
      }

      if (user && user.role !== 'Super Admin' && user.role !== 'Super Administrator') {
        if (user.companyId && task.companyId && String(task.companyId) !== String(user.companyId)) {
          return NextResponse.json({ success: false, message: 'Access Denied.' }, { status: 403 });
        }
        if (!isManagementRole(user.role) && !isTaskAssignedToUser(task, user)) {
          return NextResponse.json(
            { success: false, message: 'Access Denied: You can only view tasks assigned to you.' },
            { status: 403 }
          );
        }
      }

      return NextResponse.json({ success: true, data: task }, { status: 200 });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createTask(req: NextRequest, user: any) {
    try {
      const canCreate = await this.rbacService.checkUserPermission(user, 'Create');
      if (!canCreate) {
        return NextResponse.json(
          { success: false, message: `Access Denied: Your role (${user?.role}) does not have permission to create tasks.` },
          { status: 403 }
        );
      }

      const body = await req.json();

      if (!isManagementRole(user?.role)) {
        const userEmpId = (user?.employeeId || '').trim().toLowerCase();
        const targetEmpId = (body?.assignedToId || '').trim().toLowerCase();
        if (targetEmpId && userEmpId && targetEmpId !== userEmpId) {
          return NextResponse.json(
            { success: false, message: 'Access Denied: Employees cannot assign tasks to other employees.' },
            { status: 403 }
          );
        }
      }

      const task = await this.taskService.createTask(body, {
        companyId: user?.companyId || 'COM-001',
        branchId: user?.branchId || null,
        userId: user?.userId,
        userName: user?.name
      });
      return NextResponse.json({
        success: true,
        data: task,
        message: `Task "${task.taskName}" created successfully with code ${task.taskCode}.`
      }, { status: 201 });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 400 });
    }
  }

  async updateTask(req: NextRequest, id: string, user: any) {
    try {
      const isDeptHead = await this.isUserDepartmentHead(user);
      const isLeadOrMgmt = isLeadOrManagementRole(user?.role) || isDeptHead;
      const canUpdate = await this.rbacService.checkUserPermission(user, 'Update');
      if (!canUpdate && !isDeptHead) {
        return NextResponse.json(
          { success: false, message: `Access Denied: Your role (${user?.role}) does not have permission to modify tasks.` },
          { status: 403 }
        );
      }

      const existing = await this.taskService.getTaskById(id);
      if (!existing) {
        return NextResponse.json({ success: false, message: 'Task not found.' }, { status: 404 });
      }

      if (user && user.role !== 'Super Admin' && user.role !== 'Super Administrator') {
        if (user.companyId && existing.companyId && String(existing.companyId) !== String(user.companyId)) {
          return NextResponse.json({ success: false, message: 'Access Denied.' }, { status: 403 });
        }
        if (!isManagementRole(user.role) && !isDeptHead && !isTaskAssignedToUser(existing, user)) {
          return NextResponse.json(
            { success: false, message: 'Access Denied: You cannot modify tasks assigned to other employees.' },
            { status: 403 }
          );
        }
      }

      const body = await req.json();
      if (
        body.status &&
        body.status !== existing.status &&
        (body.status === 'Done' || existing.status === 'Done') &&
        !isLeadOrMgmt
      ) {
        return NextResponse.json(
          { success: false, message: 'Access Denied: Only Department Heads, Project Leads, or Management can move tasks to or from Completed.' },
          { status: 403 }
        );
      }
      if (!isManagementRole(user?.role)) {
        delete body.assignedTo;
        delete body.assignedToId;
      }

      const task = await this.taskService.updateTask(id, body, {
        companyId: user?.companyId,
        role: user?.role
      });
      if (!task) {
        return NextResponse.json({ success: false, message: 'Task not found.' }, { status: 404 });
      }
      return NextResponse.json({
        success: true,
        data: task,
        message: 'Task updated successfully.'
      }, { status: 200 });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 400 });
    }
  }

  async deleteTask(_req: NextRequest, id: string, user: any) {
    try {
      const canDelete = await this.rbacService.checkUserPermission(user, 'Delete');
      if (!canDelete) {
        return NextResponse.json(
          { success: false, message: `Access Denied: Your role (${user?.role}) does not have permission to delete tasks.` },
          { status: 403 }
        );
      }

      const existing = await this.taskService.getTaskById(id);
      if (!existing) {
        return NextResponse.json({ success: false, message: 'Task not found.' }, { status: 404 });
      }

      if (user && user.role !== 'Super Admin' && user.role !== 'Super Administrator') {
        if (user.companyId && existing.companyId && String(existing.companyId) !== String(user.companyId)) {
          return NextResponse.json({ success: false, message: 'Access Denied.' }, { status: 403 });
        }
        if (!isManagementRole(user.role) && !isTaskAssignedToUser(existing, user)) {
          return NextResponse.json(
            { success: false, message: 'Access Denied: You cannot delete tasks assigned to other employees.' },
            { status: 403 }
          );
        }
      }

      const success = await this.taskService.deleteTask(id);
      if (!success) {
        return NextResponse.json({ success: false, message: 'Task not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: 'Task deleted successfully.' }, { status: 200 });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }
}
