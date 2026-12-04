import { NextRequest, NextResponse } from 'next/server';
import { DocumentService } from '../services/document.service';
import { ProjectService } from '../../project/services/project.service';
import { RbacService } from '../../rbac/services/rbac.service';
import { isManagementRole } from '../../rbac/utils/accessGuard';

export class DocumentController {
  private documentService = new DocumentService();
  private projectService = new ProjectService();
  private rbacService = new RbacService();

  private async ensurePermission(
    user: any,
    permission: 'Create' | 'Read' | 'Update' | 'Delete' | 'Approve' | 'Export'
  ): Promise<NextResponse | null> {
    if ((user?.role || '').trim() === 'Client' && permission !== 'Read') {
      return NextResponse.json(
        {
          success: false,
          message: 'Access Denied: Clients have read-only access to Document Control.',
        },
        { status: 403 }
      );
    }
    if ((permission === 'Update' || permission === 'Delete') && !isManagementRole(user?.role)) {
      return NextResponse.json(
        {
          success: false,
          message: 'Access Denied: Employees cannot modify or overwrite Admin-level document control records.',
        },
        { status: 403 }
      );
    }
    const allowed = await this.rbacService.checkUserPermission(user, permission);
    if (!allowed) {
      return NextResponse.json(
        {
          success: false,
          message: `Access Denied: Your assigned role (${user?.role}) lacks "${permission}" permission.`,
        },
        { status: 403 }
      );
    }
    return null;
  }

  private async filterRecordsForUser<T extends { project?: string | null }>(
    records: T[],
    user: any,
    companyId?: string
  ): Promise<T[]> {
    const roleClean = (user?.role || '').trim();
    if (['Super Admin', 'Super Administrator', 'Company', 'Admin', 'Branch', 'Management'].includes(roleClean)) {
      return records;
    }

    const allowedProjects = await this.projectService.getAllProjects(companyId, user);
    if (allowedProjects.length === 0) return [];

    const allowedTokens = new Set<string>();
    for (const p of allowedProjects) {
      if (p.id) allowedTokens.add(String(p.id).trim().toLowerCase());
      if (p.projectCode) allowedTokens.add(String(p.projectCode).trim().toLowerCase());
      if (p.projectName) allowedTokens.add(String(p.projectName).trim().toLowerCase());
    }

    return records.filter((rec) => {
      const proj = String(rec.project || '').trim().toLowerCase();
      return Boolean(proj && allowedTokens.has(proj));
    });
  }

  private getCompanyId(user: any, searchParams?: URLSearchParams): string | undefined {
    if (user?.role === 'Super Admin') {
      return searchParams?.get('companyId') || undefined;
    }
    return user?.companyId || undefined;
  }

  private async parseJsonBody(req: NextRequest): Promise<{ body?: any; error?: NextResponse }> {
    try {
      const raw = await req.text();
      if (!raw || !raw.trim()) {
        return {
          error: NextResponse.json(
            { success: false, message: 'Request body is required and must be valid JSON.' },
            { status: 400 }
          ),
        };
      }
      const body = JSON.parse(raw);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return {
          error: NextResponse.json(
            { success: false, message: 'Request body must be a valid JSON object.' },
            { status: 400 }
          ),
        };
      }
      return { body };
    } catch {
      return {
        error: NextResponse.json(
          { success: false, message: 'Invalid JSON syntax in request body.' },
          { status: 400 }
        ),
      };
    }
  }

  // ==========================================
  // CLIENT BRIEFS
  // ==========================================
  async getBriefs(req: NextRequest, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const companyId = this.getCompanyId(user, searchParams);
      const project = searchParams.get('project') || undefined;
      const rawBriefs = await this.documentService.getAllBriefs(companyId, project);
      const briefs = await this.filterRecordsForUser(rawBriefs, user, companyId);
      return NextResponse.json({ success: true, data: briefs });
    } catch (err: any) {
      console.error('[DocumentController] getBriefs error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createBrief(req: NextRequest, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Create');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;
      if (!body.title) {
        return NextResponse.json({ success: false, message: 'Brief Title is required.' }, { status: 400 });
      }
      if (!body.author || typeof body.author !== 'string' || !body.author.trim()) {
        return NextResponse.json({ success: false, message: 'Author / Prepared By name is required.' }, { status: 400 });
      }

      // File Format Validation (BUG-028)
      if (body.fileName) {
        const fileExt = body.fileName.toLowerCase().split('.').pop() || '';
        const DISALLOWED = ['exe', 'msi', 'bat', 'cmd', 'sh', 'bin', 'js', 'ts', 'vbs', 'ps1', 'zip', 'rar', 'tar', 'gz', '7z', 'iso', 'dll', 'jar', 'scr', 'apk', 'app'];
        const ALLOWED = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'rtf', 'dwg', 'dxf', 'cad', 'rvt', 'ifc', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'];
        if (DISALLOWED.includes(fileExt) || !ALLOWED.includes(fileExt)) {
          return NextResponse.json({
            success: false,
            message: `Unsupported file format (.${fileExt}). Executable, script, and archive files (.exe, .msi, .bat, .js, .zip) are not permitted. Supported document formats: PDF, DOC, DOCX, XLS, XLSX, DWG, PNG, JPG.`
          }, { status: 400 });
        }
      }

      const companyId = this.getCompanyId(user);
      const brief = await this.documentService.createBrief(body, companyId, user);
      return NextResponse.json({ success: true, data: brief });
    } catch (err: any) {
      console.error('[DocumentController] createBrief error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async updateBrief(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Update');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;

      if (body.author !== undefined && (typeof body.author !== 'string' || !body.author.trim())) {
        return NextResponse.json({ success: false, message: 'Author / Prepared By name cannot be empty.' }, { status: 400 });
      }

      // File Format Validation (BUG-028)
      if (body.fileName) {
        const fileExt = body.fileName.toLowerCase().split('.').pop() || '';
        const DISALLOWED = ['exe', 'msi', 'bat', 'cmd', 'sh', 'bin', 'js', 'ts', 'vbs', 'ps1', 'zip', 'rar', 'tar', 'gz', '7z', 'iso', 'dll', 'jar', 'scr', 'apk', 'app'];
        const ALLOWED = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'rtf', 'dwg', 'dxf', 'cad', 'rvt', 'ifc', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'];
        if (DISALLOWED.includes(fileExt) || !ALLOWED.includes(fileExt)) {
          return NextResponse.json({
            success: false,
            message: `Unsupported file format (.${fileExt}). Executable, script, and archive files (.exe, .msi, .bat, .js, .zip) are not permitted. Supported document formats: PDF, DOC, DOCX, XLS, XLSX, DWG, PNG, JPG.`
          }, { status: 400 });
        }
      }

      const companyId = this.getCompanyId(user);
      const updated = await this.documentService.updateBrief(id, body, companyId);
      return NextResponse.json({ success: true, data: updated });
    } catch (err: any) {
      console.error('[DocumentController] updateBrief error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async deleteBrief(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Delete');
      if (denied) return denied;
      const companyId = this.getCompanyId(user);
      const success = await this.documentService.deleteBrief(id, companyId);
      if (!success) {
        return NextResponse.json({ success: false, message: 'Brief not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: 'Brief deleted successfully.' });
    } catch (err: any) {
      console.error('[DocumentController] deleteBrief error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  // ==========================================
  // MINUTES OF MEETING (MOM)
  // ==========================================
  async getMoms(req: NextRequest, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const companyId = this.getCompanyId(user, searchParams);
      const project = searchParams.get('project') || undefined;
      const rawMoms = await this.documentService.getAllMoms(companyId, project);
      const moms = await this.filterRecordsForUser(rawMoms, user, companyId);
      return NextResponse.json({ success: true, data: moms });
    } catch (err: any) {
      console.error('[DocumentController] getMoms error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createMom(req: NextRequest, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Create');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;
      if (!body.title) {
        return NextResponse.json({ success: false, message: 'MOM Title is required.' }, { status: 400 });
      }
      if (!body.host || typeof body.host !== 'string' || !body.host.trim()) {
        return NextResponse.json({ success: false, message: 'Meeting Host / Lead Architect name is required. Please manually enter the host name.' }, { status: 400 });
      }

      // File Format Validation (BUG-032: Reject .apk, .msi, and other executable/archive files)
      if (body.fileName) {
        const fileExt = body.fileName.toLowerCase().split('.').pop() || '';
        const DISALLOWED = ['exe', 'msi', 'apk', 'bat', 'cmd', 'sh', 'bin', 'js', 'ts', 'vbs', 'ps1', 'zip', 'rar', 'tar', 'gz', '7z', 'iso', 'dll', 'jar', 'scr', 'app'];
        const ALLOWED = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'rtf', 'dwg', 'dxf', 'cad', 'rvt', 'ifc', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'];
        if (DISALLOWED.includes(fileExt) || !ALLOWED.includes(fileExt)) {
          return NextResponse.json({
            success: false,
            message: `Unsupported file format (.${fileExt}). Executable, application, and archive files (.apk, .msi, .exe, .bat, .js, .zip) are not permitted. Supported document formats: PDF, DOC, DOCX, XLS, XLSX, PNG, JPG.`
          }, { status: 400 });
        }
      }

      const companyId = this.getCompanyId(user);
      const mom = await this.documentService.createMom(body, companyId, user);
      return NextResponse.json({ success: true, data: mom });
    } catch (err: any) {
      console.error('[DocumentController] createMom error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async updateMom(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Update');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;

      if (body.host !== undefined && (typeof body.host !== 'string' || !body.host.trim())) {
        return NextResponse.json({ success: false, message: 'Meeting Host / Lead Architect name cannot be empty.' }, { status: 400 });
      }

      // File Format Validation (BUG-032: Reject .apk, .msi, and other executable/archive files)
      if (body.fileName) {
        const fileExt = body.fileName.toLowerCase().split('.').pop() || '';
        const DISALLOWED = ['exe', 'msi', 'apk', 'bat', 'cmd', 'sh', 'bin', 'js', 'ts', 'vbs', 'ps1', 'zip', 'rar', 'tar', 'gz', '7z', 'iso', 'dll', 'jar', 'scr', 'app'];
        const ALLOWED = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'rtf', 'dwg', 'dxf', 'cad', 'rvt', 'ifc', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'];
        if (DISALLOWED.includes(fileExt) || !ALLOWED.includes(fileExt)) {
          return NextResponse.json({
            success: false,
            message: `Unsupported file format (.${fileExt}). Executable, application, and archive files (.apk, .msi, .exe, .bat, .js, .zip) are not permitted. Supported document formats: PDF, DOC, DOCX, XLS, XLSX, PNG, JPG.`
          }, { status: 400 });
        }
      }

      const companyId = this.getCompanyId(user);
      const updated = await this.documentService.updateMom(id, body, companyId);
      return NextResponse.json({ success: true, data: updated });
    } catch (err: any) {
      console.error('[DocumentController] updateMom error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async deleteMom(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Delete');
      if (denied) return denied;
      const companyId = this.getCompanyId(user);
      const success = await this.documentService.deleteMom(id, companyId);
      if (!success) {
        return NextResponse.json({ success: false, message: 'MOM record not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: 'MOM record deleted successfully.' });
    } catch (err: any) {
      console.error('[DocumentController] deleteMom error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  // ==========================================
  // SITE INSPECTION REPORTS
  // ==========================================
  async getSiteReports(req: NextRequest, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const companyId = this.getCompanyId(user, searchParams);
      const project = searchParams.get('project') || undefined;
      const rawReports = await this.documentService.getAllSiteReports(companyId, project);
      const reports = await this.filterRecordsForUser(rawReports, user, companyId);
      return NextResponse.json({ success: true, data: reports });
    } catch (err: any) {
      console.error('[DocumentController] getSiteReports error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createSiteReport(req: NextRequest, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Create');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;
      if (!body.title) {
        return NextResponse.json({ success: false, message: 'Site Report Title is required.' }, { status: 400 });
      }

      // Field Inspector / QA Engineer Validation (BUG-035: TC-SSA-DOC-SITE-042)
      if (!body.inspector || typeof body.inspector !== 'string' || !body.inspector.trim()) {
        return NextResponse.json({
          success: false,
          message: 'Field Inspector / QA Engineer name is required. Please manually enter the inspector name.'
        }, { status: 400 });
      }

      // Future Date Validation (BUG-034: TC-SSA-DOC-SITE-002)
      if (body.date) {
        const today = new Date().toISOString().split('T')[0];
        if (body.date > today) {
          return NextResponse.json({
            success: false,
            message: 'Inspection Date cannot be in the future. Please select today or a past date.'
          }, { status: 400 });
        }
      }

      // Attached Signed Inspection Checklist / Report Document Validation (BUG-037: TC-SSA-DOC-SITE-044)
      if (body.fileName) {
        const fileExt = body.fileName.toLowerCase().split('.').pop() || '';
        const DISALLOWED = ['exe', 'msi', 'apk', 'bat', 'cmd', 'sh', 'bin', 'js', 'ts', 'vbs', 'ps1', 'zip', 'rar', 'tar', 'gz', '7z', 'iso', 'dll', 'jar', 'scr', 'app', 'xlsx', 'xls', 'csv'];
        const ALLOWED = ['pdf', 'doc', 'docx', 'png', 'jpg', 'jpeg'];
        if (DISALLOWED.includes(fileExt) || !ALLOWED.includes(fileExt)) {
          return NextResponse.json({
            success: false,
            message: `Unsupported file format (.${fileExt}). Excel (.xlsx, .xls), application installer (.apk, .msi), archive, and executable files are not permitted for inspection checklists. Supported report formats: PDF, DOC, DOCX, PNG, JPG.`
          }, { status: 400 });
        }
      }

      // Photograph Format Validation (BUG-036: TC-SSA-DOC-SITE-043)
      if (body.photos) {
        const photosList = Array.isArray(body.photos)
          ? body.photos
          : typeof body.photos === 'string'
            ? (() => { try { return JSON.parse(body.photos); } catch { return []; } })()
            : [];

        if (Array.isArray(photosList) && photosList.length > 0) {
          const ALLOWED_PHOTO_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif'];
          for (const photo of photosList) {
            const fileName = photo.fileName || (typeof photo.url === 'string' ? photo.url.split('/').pop()?.split('?')[0] : '') || '';
            const ext = fileName.toLowerCase().split('.').pop() || '';
            if (ext && !ALLOWED_PHOTO_EXTS.includes(ext) && !photo.url?.startsWith('data:image/')) {
              return NextResponse.json({
                success: false,
                message: `Unsupported photograph format (.${ext}). Only image files (JPG, JPEG, PNG, WEBP) are allowed for site photographs. Document and application files (.xlsx, .pdf, .apk) are not permitted.`
              }, { status: 400 });
            }
          }
        }
      }

      const companyId = this.getCompanyId(user);
      const report = await this.documentService.createSiteReport(body, companyId, user);
      return NextResponse.json({ success: true, data: report });
    } catch (err: any) {
      console.error('[DocumentController] createSiteReport error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async updateSiteReport(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Update');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;

      // Field Inspector / QA Engineer Validation (BUG-035: TC-SSA-DOC-SITE-042)
      if (body.inspector !== undefined && (!body.inspector || typeof body.inspector !== 'string' || !body.inspector.trim())) {
        return NextResponse.json({
          success: false,
          message: 'Field Inspector / QA Engineer name is required. Please manually enter the inspector name.'
        }, { status: 400 });
      }

      // Future Date Validation (BUG-034: TC-SSA-DOC-SITE-002)
      if (body.date) {
        const today = new Date().toISOString().split('T')[0];
        if (body.date > today) {
          return NextResponse.json({
            success: false,
            message: 'Inspection Date cannot be in the future. Please select today or a past date.'
          }, { status: 400 });
        }
      }

      // Attached Signed Inspection Checklist / Report Document Validation (BUG-037: TC-SSA-DOC-SITE-044)
      if (body.fileName) {
        const fileExt = body.fileName.toLowerCase().split('.').pop() || '';
        const DISALLOWED = ['exe', 'msi', 'apk', 'bat', 'cmd', 'sh', 'bin', 'js', 'ts', 'vbs', 'ps1', 'zip', 'rar', 'tar', 'gz', '7z', 'iso', 'dll', 'jar', 'scr', 'app', 'xlsx', 'xls', 'csv'];
        const ALLOWED = ['pdf', 'doc', 'docx', 'png', 'jpg', 'jpeg'];
        if (DISALLOWED.includes(fileExt) || !ALLOWED.includes(fileExt)) {
          return NextResponse.json({
            success: false,
            message: `Unsupported file format (.${fileExt}). Excel (.xlsx, .xls), application installer (.apk, .msi), archive, and executable files are not permitted for inspection checklists. Supported report formats: PDF, DOC, DOCX, PNG, JPG.`
          }, { status: 400 });
        }
      }

      // Photograph Format Validation (BUG-036: TC-SSA-DOC-SITE-043)
      if (body.photos) {
        const photosList = Array.isArray(body.photos)
          ? body.photos
          : typeof body.photos === 'string'
            ? (() => { try { return JSON.parse(body.photos); } catch { return []; } })()
            : [];

        if (Array.isArray(photosList) && photosList.length > 0) {
          const ALLOWED_PHOTO_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif'];
          for (const photo of photosList) {
            const fileName = photo.fileName || (typeof photo.url === 'string' ? photo.url.split('/').pop()?.split('?')[0] : '') || '';
            const ext = fileName.toLowerCase().split('.').pop() || '';
            if (ext && !ALLOWED_PHOTO_EXTS.includes(ext) && !photo.url?.startsWith('data:image/')) {
              return NextResponse.json({
                success: false,
                message: `Unsupported photograph format (.${ext}). Only image files (JPG, JPEG, PNG, WEBP) are allowed for site photographs. Document and application files (.xlsx, .pdf, .apk) are not permitted.`
              }, { status: 400 });
            }
          }
        }
      }

      const companyId = this.getCompanyId(user);
      const updated = await this.documentService.updateSiteReport(id, body, companyId);
      return NextResponse.json({ success: true, data: updated });
    } catch (err: any) {
      console.error('[DocumentController] updateSiteReport error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async deleteSiteReport(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Delete');
      if (denied) return denied;
      const companyId = this.getCompanyId(user);
      const success = await this.documentService.deleteSiteReport(id, companyId);
      if (!success) {
        return NextResponse.json({ success: false, message: 'Site Report not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: 'Site Report deleted successfully.' });
    } catch (err: any) {
      console.error('[DocumentController] deleteSiteReport error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  // ==========================================
  // MATERIAL APPROVAL SUBMITTALS (MAS)
  // ==========================================
  async getMaterialApprovals(req: NextRequest, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const companyId = this.getCompanyId(user, searchParams);
      const project = searchParams.get('project') || undefined;
      const rawSubmittals = await this.documentService.getAllMaterialApprovals(companyId, project);
      const submittals = await this.filterRecordsForUser(rawSubmittals, user, companyId);
      return NextResponse.json({ success: true, data: submittals });
    } catch (err: any) {
      console.error('[DocumentController] getMaterialApprovals error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createMaterialApproval(req: NextRequest, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Create');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;
      if (!body.materialName) {
        return NextResponse.json({ success: false, message: 'Material Name is required.' }, { status: 400 });
      }
      const companyId = this.getCompanyId(user);
      const submittal = await this.documentService.createMaterialApproval(body, companyId, user);
      return NextResponse.json({ success: true, data: submittal });
    } catch (err: any) {
      console.error('[DocumentController] createMaterialApproval error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async reviewMaterialApproval(req: NextRequest, id: string, user: any) {
    try {
      if (!isManagementRole(user?.role)) {
        return NextResponse.json(
          { success: false, message: 'Access Denied: Only authorized Admin/Project Management roles can approve or reject material submissions.' },
          { status: 403 }
        );
      }
      const denied = await this.ensurePermission(user, 'Approve');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;
      const companyId = this.getCompanyId(user);
      const reviewed = await this.documentService.reviewMaterialApproval(id, body, companyId, user);
      return NextResponse.json({ success: true, data: reviewed });
    } catch (err: any) {
      console.error('[DocumentController] reviewMaterialApproval error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async updateMaterialApproval(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Update');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;
      const companyId = this.getCompanyId(user);
      const updated = await this.documentService.updateMaterialApproval(id, body, companyId);
      return NextResponse.json({ success: true, data: updated });
    } catch (err: any) {
      console.error('[DocumentController] updateMaterialApproval error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async deleteMaterialApproval(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Delete');
      if (denied) return denied;
      const companyId = this.getCompanyId(user);
      const success = await this.documentService.deleteMaterialApproval(id, companyId);
      if (!success) {
        return NextResponse.json({ success: false, message: 'Material submittal not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: 'Material submittal deleted successfully.' });
    } catch (err: any) {
      console.error('[DocumentController] deleteMaterialApproval error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  // ==========================================
  // QA/QC CHECKLISTS
  // ==========================================
  async getQaqcChecklists(req: NextRequest, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const companyId = this.getCompanyId(user, searchParams);
      const category = searchParams.get('category') || undefined;
      const checklists = await this.documentService.getAllQaqcChecklists(companyId, category);
      return NextResponse.json({ success: true, data: checklists });
    } catch (err: any) {
      console.error('[DocumentController] getQaqcChecklists error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createQaqcChecklist(req: NextRequest, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Create');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;
      if (!body.title) {
        return NextResponse.json({ success: false, message: 'Checklist Title is required.' }, { status: 400 });
      }
      const companyId = this.getCompanyId(user);
      const checklist = await this.documentService.createQaqcChecklist(body, companyId, user);
      return NextResponse.json({ success: true, data: checklist });
    } catch (err: any) {
      console.error('[DocumentController] createQaqcChecklist error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async updateQaqcChecklist(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Update');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;
      const companyId = this.getCompanyId(user);
      const updated = await this.documentService.updateQaqcChecklist(id, body, companyId);
      return NextResponse.json({ success: true, data: updated });
    } catch (err: any) {
      console.error('[DocumentController] updateQaqcChecklist error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async deleteQaqcChecklist(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Delete');
      if (denied) return denied;
      const companyId = this.getCompanyId(user);
      const success = await this.documentService.deleteQaqcChecklist(id, companyId);
      if (!success) {
        return NextResponse.json({ success: false, message: 'Checklist not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: 'Checklist deleted successfully.' });
    } catch (err: any) {
      console.error('[DocumentController] deleteQaqcChecklist error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  // ==========================================
  // QA/QC AUDIT RUNS
  // ==========================================
  async getQaqcAudits(req: NextRequest, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const companyId = this.getCompanyId(user, searchParams);
      const project = searchParams.get('project') || undefined;
      const rawAudits = await this.documentService.getAllQaqcAudits(companyId, project);
      const audits = await this.filterRecordsForUser(rawAudits, user, companyId);
      return NextResponse.json({ success: true, data: audits });
    } catch (err: any) {
      console.error('[DocumentController] getQaqcAudits error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async createQaqcAudit(req: NextRequest, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Create');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;
      if (!body.checklistId) {
        return NextResponse.json({ success: false, message: 'Checklist ID is required to execute an audit.' }, { status: 400 });
      }

      // File Format Validation for attached audit sheet
      if (body.fileName) {
        const fileExt = body.fileName.toLowerCase().split('.').pop() || '';
        const DISALLOWED = ['exe', 'msi', 'apk', 'bat', 'cmd', 'sh', 'bin', 'js', 'ts', 'vbs', 'ps1', 'zip', 'rar', 'tar', 'gz', '7z', 'iso', 'dll', 'jar', 'scr', 'app'];
        const ALLOWED = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'rtf', 'dwg', 'dxf', 'png', 'jpg', 'jpeg', 'webp', 'gif'];
        if (DISALLOWED.includes(fileExt) || !ALLOWED.includes(fileExt)) {
          return NextResponse.json({
            success: false,
            message: `Unsupported file format (.${fileExt}). Application and executable files (.apk, .msi, .exe, .bat, .zip) are not permitted. Supported formats: PDF, DOC, DOCX, PNG, JPG.`
          }, { status: 400 });
        }
      }

      const companyId = this.getCompanyId(user);
      const audit = await this.documentService.createQaqcAudit(body, companyId, user);
      return NextResponse.json({ success: true, data: audit });
    } catch (err: any) {
      console.error('[DocumentController] createQaqcAudit error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async updateQaqcAudit(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Update');
      if (denied) return denied;
      const parsed = await this.parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const body = parsed.body;

      // File Format Validation for attached audit sheet
      if (body.fileName) {
        const fileExt = body.fileName.toLowerCase().split('.').pop() || '';
        const DISALLOWED = ['exe', 'msi', 'apk', 'bat', 'cmd', 'sh', 'bin', 'js', 'ts', 'vbs', 'ps1', 'zip', 'rar', 'tar', 'gz', '7z', 'iso', 'dll', 'jar', 'scr', 'app'];
        const ALLOWED = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'rtf', 'dwg', 'dxf', 'png', 'jpg', 'jpeg', 'webp', 'gif'];
        if (DISALLOWED.includes(fileExt) || !ALLOWED.includes(fileExt)) {
          return NextResponse.json({
            success: false,
            message: `Unsupported file format (.${fileExt}). Application and executable files (.apk, .msi, .exe, .bat, .zip) are not permitted. Supported formats: PDF, DOC, DOCX, PNG, JPG.`
          }, { status: 400 });
        }
      }

      const companyId = this.getCompanyId(user);
      const updated = await this.documentService.updateQaqcAudit(id, body, companyId, user);
      return NextResponse.json({ success: true, data: updated });
    } catch (err: any) {
      console.error('[DocumentController] updateQaqcAudit error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async deleteQaqcAudit(req: NextRequest, id: string, user: any) {
    try {
      const denied = await this.ensurePermission(user, 'Delete');
      if (denied) return denied;
      const companyId = this.getCompanyId(user);
      const success = await this.documentService.deleteQaqcAudit(id, companyId);
      if (!success) {
        return NextResponse.json({ success: false, message: 'Audit run not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: 'Audit run deleted successfully.' });
    } catch (err: any) {
      console.error('[DocumentController] deleteQaqcAudit error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }
}
