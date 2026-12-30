import { NextRequest, NextResponse } from 'next/server';
import { ClientService } from '../services/client.service';
import { RbacService } from '../../rbac/services/rbac.service';

export class ClientController {
  private clientService: ClientService;
  private rbacService = new RbacService();

  constructor() {
    this.clientService = new ClientService();
  }

  private isClientAllowedForRecord(user: any, client: any): boolean {
    if ((user?.role || '').trim() !== 'Client') return true;
    const uEmail = String(user?.email || '').trim().toLowerCase();
    const cEmail = String(client?.email || '').trim().toLowerCase();
    return Boolean(uEmail && cEmail && uEmail === cEmail);
  }

  private isCompanyAllowedForRecord(user: any, client: any): boolean {
    const role = (user?.role || '').trim();
    if (role === 'Super Admin' || role === 'Super Administrator') return true;
    const userComp = String(user?.companyId || '').trim();
    const clientComp = String(client?.companyId || '').trim();
    return Boolean(userComp && clientComp && userComp === clientComp);
  }

  async getAllClients(req: NextRequest, user: any) {
    try {
      const { searchParams } = new URL(req.url);
      const search = searchParams.get('search') || undefined;

      let clients = await this.clientService.getAllClients(
        {
          companyId: user.companyId || '',
          branchId: user.branchId || null,
          role: user.role
        },
        search
      );
      if ((user?.role || '').trim() === 'Client') {
        clients = clients.filter(c => this.isClientAllowedForRecord(user, c));
      }
      return NextResponse.json({ success: true, data: clients });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  }

  async getClientById(req: NextRequest, id: string, user?: any) {
    try {
      const client = await this.clientService.getClientById(id);
      if (user && (!this.isCompanyAllowedForRecord(user, client) || !this.isClientAllowedForRecord(user, client))) {
        return NextResponse.json({ success: false, message: 'Access Denied: You can only view your own company client record.' }, { status: 403 });
      }
      return NextResponse.json({ success: true, data: client });
    } catch (err: any) {
      const status = err.message.includes('not found') ? 404 : 500;
      return NextResponse.json({ success: false, message: err.message }, { status });
    }
  }

  async createClient(req: NextRequest, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot create client records.' }, { status: 403 });
      }
      const canCreate = await this.rbacService.checkUserPermission(user, 'Create');
      if (!canCreate) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to create client records.' }, { status: 403 });
      }

      const body = await req.json();
      const client = await this.clientService.createClient(body, {
        companyId: user.companyId || '',
        branchId: user.branchId || null,
        role: user.role,
        userId: user.userId || ''
      });
      return NextResponse.json({ success: true, data: client, message: 'Client created successfully.' }, { status: 201 });
    } catch (err: any) {
      return NextResponse.json({ success: false, message: err.message }, { status: 400 });
    }
  }

  async updateClient(req: NextRequest, id: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot modify or overwrite Admin-created client records.' }, { status: 403 });
      }
      const canUpdate = await this.rbacService.checkUserPermission(user, 'Update');
      if (!canUpdate) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to modify client records.' }, { status: 403 });
      }
      const roleClean = (user?.role || '').trim();
      const isPrivilegedManager = ['Super Admin', 'Super Administrator', 'Company', 'Admin', 'Branch', 'Management'].includes(roleClean);
      if (!isPrivilegedManager) {
        return NextResponse.json(
          { success: false, message: 'Access Denied: Employees cannot modify or overwrite Admin-created client records.' },
          { status: 403 }
        );
      }

      const existing = await this.clientService.getClientById(id);
      if (!this.isCompanyAllowedForRecord(user, existing)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Cannot modify another company\'s client record.' }, { status: 403 });
      }

      const body = await req.json();
      const updated = await this.clientService.updateClient(id, body, {
        companyId: user.companyId || '',
        role: user.role
      });
      return NextResponse.json({ success: true, data: updated, message: 'Client updated successfully.' });
    } catch (err: any) {
      const status = err.message.includes('not found') ? 404 : 400;
      return NextResponse.json({ success: false, message: err.message }, { status });
    }
  }

  async deleteClient(req: NextRequest, id: string, user: any) {
    try {
      if (user?.role === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients cannot delete client records.' }, { status: 403 });
      }
      const canDelete = await this.rbacService.checkUserPermission(user, 'Delete');
      if (!canDelete) {
        return NextResponse.json({ success: false, message: 'Access Denied: You do not have permission to delete client records.' }, { status: 403 });
      }
      const roleClean = (user?.role || '').trim();
      if (!['Super Admin', 'Super Administrator', 'Company', 'Admin', 'Branch', 'Management'].includes(roleClean)) {
        return NextResponse.json(
          { success: false, message: 'Access Denied: Employees cannot delete Admin-created client records.' },
          { status: 403 }
        );
      }

      const existing = await this.clientService.getClientById(id);
      if (!this.isCompanyAllowedForRecord(user, existing)) {
        return NextResponse.json({ success: false, message: 'Access Denied: Cannot delete another company\'s client record.' }, { status: 403 });
      }

      await this.clientService.deleteClient(id);
      return NextResponse.json({ success: true, message: 'Client deleted successfully.' });
    } catch (err: any) {
      const status = err.message.includes('not found') ? 404 : 400;
      return NextResponse.json({ success: false, message: err.message }, { status });
    }
  }

  async getClientLeads(req: NextRequest, id: string, user?: any) {
    try {
      if (user) {
        const client = await this.clientService.getClientById(id);
        if (!this.isCompanyAllowedForRecord(user, client) || !this.isClientAllowedForRecord(user, client)) {
          return NextResponse.json({ success: false, message: 'Access Denied.' }, { status: 403 });
        }
      }
      const leads = await this.clientService.getClientLeads(id);
      return NextResponse.json({ success: true, data: leads });
    } catch (err: any) {
      const status = err.message.includes('not found') ? 404 : 500;
      return NextResponse.json({ success: false, message: err.message }, { status });
    }
  }

  async getClientProjects(req: NextRequest, id: string, user?: any) {
    try {
      if (user) {
        const client = await this.clientService.getClientById(id);
        if (!this.isCompanyAllowedForRecord(user, client) || !this.isClientAllowedForRecord(user, client)) {
          return NextResponse.json({ success: false, message: 'Access Denied.' }, { status: 403 });
        }
      }
      const projects = await this.clientService.getClientProjects(id);
      return NextResponse.json({ success: true, data: projects });
    } catch (err: any) {
      const status = err.message.includes('not found') ? 404 : 500;
      return NextResponse.json({ success: false, message: err.message }, { status });
    }
  }
}
