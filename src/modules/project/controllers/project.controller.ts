import { NextRequest, NextResponse } from 'next/server';
import { ProjectService } from '../services/project.service';
import { RbacService } from '../../rbac/services/rbac.service';
import { isAdminRole, isManagementRole, isAdminCreatorLabel } from '../../rbac/utils/accessGuard';

export class ProjectController {
  private projectService = new ProjectService();
  private rbacService = new RbacService();

  private async authorizeMutation(
    user: any,
    permission: 'Create' | 'Update' | 'Delete' | 'Approve',
    clientDenyMessage: string,
    rbacDenyMessage: string
  ): Promise<NextResponse | null> {
    if ((user?.role || '').trim() === 'Client') {
      return NextResponse.json({ success: false, message: clientDenyMessage }, { status: 403 });
    }
    const allowed = await this.rbacService.checkUserPermission(user, permission);
    if (!allowed) {
      return NextResponse.json({ success: false, message: rbacDenyMessage }, { status: 403 });
    }
    return null;
  }

  private isNonManagementOwner(user: any, creator?: string | null, isSystem = false): boolean {
    if (isManagementRole(user?.role)) return true;
    if (isSystem) return false;
    const creatorTrimmed = (creator || '').trim();
    if (!creatorTrimmed || isAdminCreatorLabel(creatorTrimmed)) return false;
    const creatorLower = creatorTrimmed.toLowerCase();
    const actorName = (user?.name || '').trim().toLowerCase();
    const actorEmail = (user?.email || '').trim().toLowerCase();
    return Boolean((actorName && creatorLower === actorName) || (actorEmail && creatorLower === actorEmail));
  }

  private getCompanyId(user: any, searchParams?: URLSearchParams): string | undefined {
    if (user?.role === 'Super Admin') {
      return searchParams?.get('companyId') || undefined;
    }
    return user?.companyId || undefined;
  }

  async getProjects(req: NextRequest, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const companyId = this.getCompanyId(user, searchParams);
      const projects = await this.projectService.getAllProjects(companyId, user);
      return NextResponse.json({ success: true, data: projects });
    } catch (err: any) {
      console.error('[ProjectController] getProjects error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createProject(req: NextRequest, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot create projects.' }, { status: 403 });
      }
      const canCreate = await this.rbacService.checkUserPermission(user, 'Create');
      if (!canCreate) {
        return NextResponse.json({ success: false, message: 'Access Denied: Your assigned role lacks required "Create" permission.' }, { status: 403 });
      }
      const body = await req.json();
      if (!body.projectName || !body.projectName.trim()) {
        return NextResponse.json({ success: false, message: 'Project Name is required.' }, { status: 400 });
      }
      const trimmedName = body.projectName.trim();
      if (trimmedName.length < 2 || trimmedName.length > 50) {
        return NextResponse.json({ success: false, message: 'Project Name must be between 2 and 50 characters.' }, { status: 400 });
      }
      if (!/[a-zA-Z]/.test(trimmedName)) {
        return NextResponse.json({ success: false, message: 'Project Name must contain letters and cannot be only numeric or special characters.' }, { status: 400 });
      }
      if (!body.projectPrefix || !body.projectPrefix.trim()) {
        return NextResponse.json({ success: false, message: 'Project Code Prefix is required.' }, { status: 400 });
      }
      const cleanPrefix = body.projectPrefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleanPrefix.length < 2 || cleanPrefix.length > 5) {
        return NextResponse.json({ success: false, message: 'Project Code Prefix must be between 2 and 5 alphanumeric characters.' }, { status: 400 });
      }
      const budgetNum = Number(body.budget);
      if (body.budget === undefined || body.budget === null || isNaN(budgetNum) || budgetNum <= 0) {
        return NextResponse.json({ success: false, message: 'Agreed Contract / Project Value must be a valid positive amount.' }, { status: 400 });
      }

      const companyId = user?.role === 'Super Admin'
        ? (body.companyId || user?.companyId)
        : user?.companyId;

      const project = await this.projectService.createProject({
        ...body,
        projectName: trimmedName,
        projectPrefix: cleanPrefix,
        budget: budgetNum,
        companyId
      });
      return NextResponse.json({ success: true, data: project });
    } catch (err: any) {
      console.error('[ProjectController] createProject error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 400 });
    }
  }

  async getProjectById(req: NextRequest, projectId: string, user: any) {
    try {
      const companyId = this.getCompanyId(user);
      const project = await this.projectService.getProjectById(projectId, companyId);
      if (!project) {
        return NextResponse.json({ success: false, message: 'Project not found.' }, { status: 404 });
      }
      if ((user?.role || '').trim() === 'Client') {
        const allowed = await this.projectService.canUserAccessProject(project as any, user, companyId);
        if (!allowed) {
          return NextResponse.json({ success: false, message: 'Access Denied: You do not have access to this project.' }, { status: 403 });
        }
      }
      return NextResponse.json({ success: true, data: project });
    } catch (err: any) {
      console.error('[ProjectController] getProjectById error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async updateProject(req: NextRequest, projectId: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot modify or overwrite Admin-created project records.' }, { status: 403 });
      }
      if (!isManagementRole(user?.role)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Employees cannot modify or overwrite Admin-created project records.' }, { status: 403 });
      }
      const canUpdate = await this.rbacService.checkUserPermission(user, 'Update');
      if (!canUpdate) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to modify or overwrite this project record.' }, { status: 403 });
      }
      const companyId = this.getCompanyId(user);
      const body = await req.json();
      const updated = await this.projectService.updateProject(projectId, body, companyId);
      return NextResponse.json({ success: true, data: updated, message: 'Project updated successfully.' });
    } catch (err: any) {
      console.error('[ProjectController] updateProject error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async resendClientCredentials(req: NextRequest, projectId: string, user: any) {
    try {
      const denied = await this.authorizeMutation(
        user,
        'Update',
        'Access Denied: Clients cannot resend portal credentials.',
        'Access Denied: You do not have permission to resend client credentials.'
      );
      if (denied) return denied;
      const body = await req.json().catch(() => ({}));
      const result = await this.projectService.resendClientCredentials(projectId, body?.email);
      return NextResponse.json(result);
    } catch (err: any) {
      console.error('[ProjectController] resendClientCredentials error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async deleteProject(req: NextRequest, projectId: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot delete project records.' }, { status: 403 });
      }
      if (!isAdminRole(user?.role)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Only Administrators can delete Admin-created project records.' }, { status: 403 });
      }
      const canDelete = await this.rbacService.checkUserPermission(user, 'Delete');
      if (!canDelete) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to delete Admin-created project records.' }, { status: 403 });
      }
      const companyId = this.getCompanyId(user);
      await this.projectService.deleteProject(projectId, companyId);
      return NextResponse.json({ success: true, message: 'Project deleted successfully' });
    } catch (err: any) {
      console.error('[ProjectController] deleteProject error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 400 });
    }
  }

  async getAllDisciplines(req: NextRequest, user: any) {
    try {
      const disciplines = await this.projectService.getAllDisciplines();
      return NextResponse.json({ success: true, data: disciplines });
    } catch (err: any) {
      console.error('[ProjectController] getAllDisciplines error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createDiscipline(req: NextRequest, user: any) {
    try {
      const denied = await this.authorizeMutation(
        user,
        'Create',
        'Access Denied: Clients cannot create disciplines.',
        'Access Denied: You do not have permission to create disciplines.'
      );
      if (denied) return denied;
      const body = await req.json();
      if (!body.code || !body.name) {
        return NextResponse.json({ success: false, message: 'Discipline Code and Name are required.' }, { status: 400 });
      }
      const created = await this.projectService.createDisciplineMaster(body);
      return NextResponse.json({ success: true, data: created });
    } catch (err: any) {
      console.error('[ProjectController] createDiscipline error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async addProjectDiscipline(req: NextRequest, projectId: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot add discipline folders.' }, { status: 403 });
      }
      const canCreate = await this.rbacService.checkUserPermission(user, 'Create');
      if (!canCreate) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to add discipline folders.' }, { status: 403 });
      }
      const body = await req.json();
      if (!body.disciplineCode) {
        return NextResponse.json({ success: false, message: 'Discipline Code is required.' }, { status: 400 });
      }
      const companyId = this.getCompanyId(user);
      const updatedProject = await this.projectService.addProjectDiscipline(projectId, body.disciplineCode, companyId);
      return NextResponse.json({ success: true, data: updatedProject });
    } catch (err: any) {
      console.error('[ProjectController] addProjectDiscipline error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async deleteProjectDiscipline(req: NextRequest, projectId: string, disciplineCode: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot delete project folders.' }, { status: 403 });
      }
      if (!isManagementRole(user?.role)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Employees cannot delete Admin-configured project disciplines.' }, { status: 403 });
      }
      const canDelete = await this.rbacService.checkUserPermission(user, 'Delete');
      if (!canDelete) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to delete project folders.' }, { status: 403 });
      }
      const companyId = this.getCompanyId(user);
      const updatedProject = await this.projectService.deleteProjectDiscipline(projectId, disciplineCode, companyId);
      return NextResponse.json({ success: true, data: updatedProject });
    } catch (err: any) {
      console.error('[ProjectController] deleteProjectDiscipline error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async getProjectDrawings(req: NextRequest, projectId: string, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const disciplineCode = searchParams.get('discipline') || undefined;
      const companyId = this.getCompanyId(user);
      if ((user?.role || '').trim() === 'Client') {
        const allowed = await this.projectService.canUserAccessProject(projectId, user, companyId);
        if (!allowed) {
          return NextResponse.json({ success: false, message: 'Access Denied: You do not have access to this project drawings.' }, { status: 403 });
        }
      }
      const drawings = await this.projectService.getProjectDrawings(projectId, disciplineCode, companyId);
      return NextResponse.json({ success: true, data: drawings });
    } catch (err: any) {
      console.error('[ProjectController] getProjectDrawings error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createProjectDrawing(req: NextRequest, projectId: string, user: any) {
    try {
      const denied = await this.authorizeMutation(
        user,
        'Create',
        'Access Denied: Clients cannot upload or add project drawings.',
        'Access Denied: You do not have permission to add project drawings.'
      );
      if (denied) return denied;
      const body = await req.json();
      const companyId = this.getCompanyId(user);
      const drawing = await this.projectService.createProjectDrawing(projectId, body, companyId);
      return NextResponse.json({ success: true, data: drawing });
    } catch (err: any) {
      console.error('[ProjectController] createProjectDrawing error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async getDrawingDetails(req: NextRequest, drawingId: string, user: any) {
    try {
      if ((user?.role || '').trim() === 'Client') {
        const allowed = await this.projectService.canUserAccessDrawing(drawingId, user);
        if (!allowed) {
          return NextResponse.json({ success: false, message: 'Access Denied: You do not have access to this drawing.' }, { status: 403 });
        }
      }
      const drawing = await this.projectService.getDrawingDetails(drawingId);
      return NextResponse.json({ success: true, data: drawing });
    } catch (err: any) {
      console.error('[ProjectController] getDrawingDetails error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async updateDrawing(req: NextRequest, drawingId: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot modify or overwrite Admin-created drawing records.' }, { status: 403 });
      }
      const canUpdate = await this.rbacService.checkUserPermission(user, 'Update');
      if (!canUpdate) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to modify drawing records.' }, { status: 403 });
      }
      const body = await req.json();
      const updated = await this.projectService.updateDrawing(drawingId, body);
      return NextResponse.json({ success: true, data: updated });
    } catch (err: any) {
      console.error('[ProjectController] updateDrawing error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async finaliseDrawing(req: NextRequest, drawingId: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot finalise drawings.' }, { status: 403 });
      }
      const canApprove = await this.rbacService.checkUserPermission(user, 'Approve');
      if (!canApprove) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to finalise drawings.' }, { status: 403 });
      }
      const companyId = this.getCompanyId(user);
      const result = await this.projectService.finaliseDrawing(drawingId, companyId);
      return NextResponse.json({
        success: true,
        data: result,
        message: 'Drawing successfully finalised and remaining drawings moved to Superseded folder.'
      });
    } catch (err: any) {
      console.error('[ProjectController] finaliseDrawing error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async addDrawingRevision(req: NextRequest, drawingId: string, user: any) {
    try {
      if ((user?.role || '').trim() === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot upload revisions to drawings.' }, { status: 403 });
      }
      const canCreate = await this.rbacService.checkUserPermission(user, 'Create');
      const canUpdate = await this.rbacService.checkUserPermission(user, 'Update');
      if (!canCreate && !canUpdate) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to upload drawing revisions.' }, { status: 403 });
      }
      const body = await req.json();
      const updatedDrawing = await this.projectService.addDrawingRevision({
        drawingId,
        ...body,
        uploadedBy: user?.email || user?.name || 'User'
      });
      return NextResponse.json({ success: true, data: updatedDrawing });
    } catch (err: any) {
      console.error('[ProjectController] addDrawingRevision error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async getDrawingTypes(req: NextRequest, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const disciplineCode = searchParams.get('discipline') || undefined;
      const types = await this.projectService.getDrawingTypes(disciplineCode);
      return NextResponse.json({ success: true, data: types });
    } catch (err: any) {
      console.error('[ProjectController] getDrawingTypes error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async saveDrawingType(req: NextRequest, user: any) {
    try {
      const denied = await this.authorizeMutation(
        user,
        'Update',
        'Access Denied: Clients cannot modify drawing types.',
        'Access Denied: You do not have permission to configure drawing types.'
      );
      if (denied) return denied;
      const body = await req.json();
      const dt = await this.projectService.saveDrawingType(body);
      return NextResponse.json({ success: true, data: dt });
    } catch (err: any) {
      console.error('[ProjectController] saveDrawingType error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  // --- FOLDERS CONTROLLER METHODS ---
  async getProjectFolders(req: NextRequest, projectId: string, user: any) {
    try {
      const companyId = this.getCompanyId(user);
      if ((user?.role || '').trim() === 'Client') {
        const allowed = await this.projectService.canUserAccessProject(projectId, user, companyId);
        if (!allowed) {
          return NextResponse.json({ success: false, message: 'Access Denied: You do not have access to this project folders.' }, { status: 403 });
        }
      }
      const result = await this.projectService.getProjectFolders(projectId, companyId);
      return NextResponse.json({ success: true, data: result.folders, project: result.project });
    } catch (err: any) {
      console.error('[ProjectController] getProjectFolders error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createFolder(req: NextRequest, projectId: string, user: any) {
    try {
      const denied = await this.authorizeMutation(
        user,
        'Create',
        'Access Denied: Clients cannot create project folders.',
        'Access Denied: You do not have permission to create project folders.'
      );
      if (denied) return denied;
      const body = await req.json();
      if (!body.name || !body.name.trim()) {
        return NextResponse.json({ success: false, message: 'Folder name is required.' }, { status: 400 });
      }
      const trimmedName = body.name.trim();
      if (trimmedName.length < 2 || trimmedName.length > 50) {
        return NextResponse.json({ success: false, message: 'Folder name must be between 2 and 50 characters.' }, { status: 400 });
      }
      if (!/[a-zA-Z0-9]/.test(trimmedName)) {
        return NextResponse.json({ success: false, message: 'Folder name cannot contain only special characters.' }, { status: 400 });
      }
      if (/^\d+$/.test(trimmedName.replace(/[\s_.\-&()'/]+/g, '')) || !/[a-zA-Z]/.test(trimmedName)) {
        return NextResponse.json({ success: false, message: 'Folder name cannot be numeric-only and must contain letters.' }, { status: 400 });
      }
      if (!/^[a-zA-Z0-9\s_.\-&()'/]+$/.test(trimmedName)) {
        return NextResponse.json({ success: false, message: 'Folder name contains invalid characters.' }, { status: 400 });
      }
      const companyId = this.getCompanyId(user);
      const folder = await this.projectService.createFolder({
        projectId,
        parentFolderId: body.parentFolderId || null,
        name: trimmedName,
        folderType: body.folderType || 'CUSTOM',
        createdBy: user?.name || user?.email || 'User'
      }, companyId);
      return NextResponse.json({ success: true, data: folder });
    } catch (err: any) {
      console.error('[ProjectController] createFolder error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async renameFolder(req: NextRequest, folderId: string, user: any) {
    try {
      const denied = await this.authorizeMutation(
        user,
        'Update',
        'Access Denied: Clients cannot rename project folders.',
        'Access Denied: You do not have permission to rename project folders.'
      );
      if (denied) return denied;
      const body = await req.json();
      if (!body.name || !body.name.trim()) {
        return NextResponse.json({ success: false, message: 'New folder name is required.' }, { status: 400 });
      }
      const trimmedName = body.name.trim();
      if (trimmedName.length < 2 || trimmedName.length > 50) {
        return NextResponse.json({ success: false, message: 'Folder name must be between 2 and 50 characters.' }, { status: 400 });
      }
      if (!/[a-zA-Z0-9]/.test(trimmedName)) {
        return NextResponse.json({ success: false, message: 'Folder name cannot contain only special characters.' }, { status: 400 });
      }
      if (/^\d+$/.test(trimmedName.replace(/[\s_.\-&()'/]+/g, '')) || !/[a-zA-Z]/.test(trimmedName)) {
        return NextResponse.json({ success: false, message: 'Folder name cannot be numeric-only and must contain letters.' }, { status: 400 });
      }
      if (!/^[a-zA-Z0-9\s_.\-&()'/]+$/.test(trimmedName)) {
        return NextResponse.json({ success: false, message: 'Folder name contains invalid characters.' }, { status: 400 });
      }
      const existingFolder = await this.projectService.getFolderById(folderId);
      if (!existingFolder) {
        return NextResponse.json({ success: false, message: 'Folder not found.' }, { status: 404 });
      }
      if (!this.isNonManagementOwner(user, existingFolder.createdBy, existingFolder.isSystemFolder)) {
        return NextResponse.json(
          { success: false, message: 'Access Denied: Employees cannot rename or overwrite Admin-created or system project folders.' },
          { status: 403 }
        );
      }
      const updated = await this.projectService.renameFolder(folderId, trimmedName);
      return NextResponse.json({ success: true, data: updated });
    } catch (err: any) {
      console.error('[ProjectController] renameFolder error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async deleteFolder(req: NextRequest, folderId: string, user: any) {
    try {
      const denied = await this.authorizeMutation(
        user,
        'Delete',
        'Access Denied: Clients cannot delete project folders.',
        'Access Denied: You do not have permission to delete project folders.'
      );
      if (denied) return denied;
      const existingFolder = await this.projectService.getFolderById(folderId);
      if (!existingFolder) {
        return NextResponse.json({ success: false, message: 'Folder not found.' }, { status: 404 });
      }
      if (!this.isNonManagementOwner(user, existingFolder.createdBy, existingFolder.isSystemFolder)) {
        return NextResponse.json(
          { success: false, message: 'Access Denied: Employees cannot delete Admin-created or system project folders.' },
          { status: 403 }
        );
      }
      const ok = await this.projectService.deleteFolder(folderId);
      if (!ok) {
        return NextResponse.json({ success: false, message: 'Folder not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: 'Folder deleted successfully.' });
    } catch (err: any) {
      console.error('[ProjectController] deleteFolder error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async initProjectFolderHierarchy(req: NextRequest, projectId: string, user: any) {
    try {
      const denied = await this.authorizeMutation(
        user,
        'Create',
        'Access Denied: Clients cannot initialize project folder templates.',
        'Access Denied: You do not have permission to initialize project folders.'
      );
      if (denied) return denied;
      const companyId = this.getCompanyId(user);
      const folders = await this.projectService.initProjectFolderHierarchy(
        projectId,
        user?.name || user?.email || 'System',
        companyId
      );
      return NextResponse.json({ success: true, data: folders });
    } catch (err: any) {
      console.error('[ProjectController] initProjectFolderHierarchy error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  // --- PROJECT FILES CONTROLLER METHODS ---
  async getProjectFiles(req: NextRequest, projectId: string, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const folderId = searchParams.get('folderId') || undefined;
      const companyId = this.getCompanyId(user);
      if ((user?.role || '').trim() === 'Client') {
        const allowed = await this.projectService.canUserAccessProject(projectId, user, companyId);
        if (!allowed) {
          return NextResponse.json({ success: false, message: 'Access Denied: You do not have access to this project files.' }, { status: 403 });
        }
      }
      const files = await this.projectService.getProjectFiles(projectId, folderId, companyId);
      return NextResponse.json({ success: true, data: files });
    } catch (err: any) {
      console.error('[ProjectController] getProjectFiles error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createProjectFile(req: NextRequest, projectId: string, user: any) {
    try {
      const denied = await this.authorizeMutation(
        user,
        'Create',
        'Access Denied: Clients cannot add or upload project files.',
        'Access Denied: You do not have permission to upload project files.'
      );
      if (denied) return denied;
      const body = await req.json();
      if (!body.folderId || !body.fileName || !body.filePath) {
        return NextResponse.json({
          success: false,
          message: 'folderId, fileName, and filePath are required.'
        }, { status: 400 });
      }
      const companyId = this.getCompanyId(user);
      const file = await this.projectService.createProjectFile({
        projectId,
        folderId: body.folderId,
        fileName: body.fileName,
        filePath: body.filePath,
        fileType: body.fileType,
        fileSize: body.fileSize,
        tagLine: body.tagLine || body.tag,
        tags: body.tags || body.tag,
        tag: body.tag || body.tagLine || body.tags,
        areaOfUsage: body.areaOfUsage,
        drawingType: body.drawingType,
        isTemporary: body.isTemporary ? Boolean(body.isTemporary) : false,
        uploadedBy: user?.name || user?.email || 'User'
      }, companyId);
      return NextResponse.json({ success: true, data: file });
    } catch (err: any) {
      console.error('[ProjectController] createProjectFile error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async renameProjectFile(req: NextRequest, fileId: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot modify project file metadata.' }, { status: 403 });
      }
      const canUpdate = await this.rbacService.checkUserPermission(user, 'Update');
      if (!canUpdate) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to modify project files.' }, { status: 403 });
      }
      const existingFile = await this.projectService.getProjectFileById(fileId);
      if (!existingFile) {
        return NextResponse.json({ success: false, message: 'File not found.' }, { status: 404 });
      }
      if (!this.isNonManagementOwner(user, existingFile.uploadedBy)) {
        return NextResponse.json(
          { success: false, message: 'Access Denied: Employees cannot edit or overwrite Admin-created project files.' },
          { status: 403 }
        );
      }
      const body = await req.json();
      if (!body.fileName && body.tagLine === undefined && body.tags === undefined && body.tag === undefined && body.areaOfUsage === undefined && body.drawingType === undefined && body.isTemporary === undefined) {
        return NextResponse.json({ success: false, message: 'At least one field to update is required.' }, { status: 400 });
      }
      const updates: any = {};
      if (body.fileName) updates.fileName = body.fileName.trim();
      if (body.tagLine !== undefined) updates.tagLine = body.tagLine ? body.tagLine.trim() : null;
      if (body.tags !== undefined) updates.tags = body.tags ? body.tags.trim() : null;
      if (body.tag !== undefined) {
        updates.tag = body.tag ? body.tag.trim() : null;
        updates.tagLine = updates.tag;
        updates.tags = updates.tag;
      }
      if (body.areaOfUsage !== undefined) updates.areaOfUsage = body.areaOfUsage ? body.areaOfUsage.trim() : null;
      if (body.drawingType !== undefined) updates.drawingType = body.drawingType ? body.drawingType.trim() : null;
      if (body.isTemporary !== undefined) updates.isTemporary = Boolean(body.isTemporary);

      const updated = await this.projectService.updateProjectFile(fileId, updates);
      return NextResponse.json({ success: true, data: updated });
    } catch (err: any) {
      console.error('[ProjectController] renameProjectFile error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async deleteProjectFile(req: NextRequest, fileId: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot delete project files.' }, { status: 403 });
      }
      const canDelete = await this.rbacService.checkUserPermission(user, 'Delete');
      if (!canDelete) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to delete project files.' }, { status: 403 });
      }
      const existingFile = await this.projectService.getProjectFileById(fileId);
      if (!existingFile) {
        return NextResponse.json({ success: false, message: 'File not found.' }, { status: 404 });
      }
      if (!this.isNonManagementOwner(user, existingFile.uploadedBy)) {
        return NextResponse.json(
          { success: false, message: 'Access Denied: Employees cannot delete Admin-created project files.' },
          { status: 403 }
        );
      }
      const ok = await this.projectService.deleteProjectFile(fileId);
      if (!ok) {
        return NextResponse.json({ success: false, message: 'File not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: 'File deleted successfully.' });
    } catch (err: any) {
      console.error('[ProjectController] deleteProjectFile error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async handleFileApprovalAction(req: NextRequest, fileId: string, user: any) {
    try {
      const body = await req.json();
      if (!body.action) {
        return NextResponse.json({ success: false, message: 'Approval action is required.' }, { status: 400 });
      }
      const actionUpper = String(body.action || '').trim().toUpperCase();
      const roleClean = (user?.role || '').trim();
      if (roleClean === 'Client') {
        if (!['CLIENT_APPROVE', 'CLIENT_REJECT'].includes(actionUpper)) {
          return NextResponse.json(
            { success: false, message: 'Access Denied: Clients can only perform client sign-off or revision requests on dispatched deliverables.' },
            { status: 403 }
          );
        }
      } else if (actionUpper === 'SUBMIT_L1') {
        const canCreate = await this.rbacService.checkUserPermission(user, 'Create');
        const canUpdate = await this.rbacService.checkUserPermission(user, 'Update');
        if (!canCreate && !canUpdate) {
          return NextResponse.json({ success: false, message: 'Access Denied: Your role cannot submit files for review.' }, { status: 403 });
        }
      } else {
        const canApprove = await this.rbacService.checkUserPermission(user, 'Approve');
        if (!canApprove) {
          return NextResponse.json({ success: false, message: 'Access Denied: Your role lacks Approve permission.' }, { status: 403 });
        }
      }

      const updatedFile = await this.projectService.handleFileApprovalAction(
        fileId,
        body.action,
        {
          name: user?.name || user?.userId || 'User',
          role: user?.role || 'User',
          email: user?.email,
          userId: user?.userId
        },
        body.notes
      );

      return NextResponse.json({ success: true, data: updatedFile });
    } catch (err: any) {
      console.error('[ProjectController] handleFileApprovalAction error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }
}

