import { NextResponse } from 'next/server';
import { RbacService } from '../services/rbac.service';

export type PermissionAction = 'Create' | 'Read' | 'Update' | 'Delete' | 'Approve' | 'Export';

export const SUPER_ADMIN_ROLES = ['Super Admin', 'Super Administrator'];
export const ADMIN_ROLES = ['Super Admin', 'Super Administrator', 'Company', 'Admin'];
export const MANAGEMENT_ROLES = [
  'Super Admin',
  'Super Administrator',
  'Company',
  'Admin',
  'Branch',
  'Project Manager',
  'Manager',
];

export const normalizeRoleName = (role?: string | null): string => (role || '').trim();

export const isSuperAdminRole = (role?: string | null): boolean =>
  SUPER_ADMIN_ROLES.includes(normalizeRoleName(role));

export const isAdminRole = (role?: string | null): boolean =>
  ADMIN_ROLES.includes(normalizeRoleName(role));

export const isManagementRole = (role?: string | null): boolean =>
  MANAGEMENT_ROLES.includes(normalizeRoleName(role));

export const isClientRole = (role?: string | null): boolean =>
  normalizeRoleName(role).toLowerCase() === 'client';

/**
 * Checks whether a creator label/role string indicates an Admin-created record
 * so non-admin Employees cannot edit or overwrite Admin-owned records.
 */
export const isAdminCreatorLabel = (creator?: string | null): boolean => {
  if (!creator) return false;
  const normalized = creator.trim().toLowerCase();
  return (
    normalized === 'admin' ||
    normalized === 'administrator' ||
    normalized === 'company' ||
    normalized === 'super admin' ||
    normalized === 'super administrator' ||
    /\b(admin|super admin|administrator)\b/i.test(normalized)
  );
};

export const forbiddenResponse = (message = 'Forbidden: You do not have permission to perform this action.') =>
  NextResponse.json({ success: false, message }, { status: 403 });

/**
 * Unified backend RBAC + role boundary check helper for Next.js App Router API routes & controllers.
 */
export async function authorizeRbacAction(
  rbacService: RbacService,
  user: any,
  action: PermissionAction,
  options: {
    blockClient?: boolean;
    adminOnly?: boolean;
    managementOnly?: boolean;
    allowedRoles?: string[];
    message?: string;
  } = {}
): Promise<NextResponse | null> {
  if (!user) {
    return NextResponse.json({ success: false, message: 'Unauthorized: Authentication required.' }, { status: 401 });
  }

  const role = normalizeRoleName(user.role);

  if (options.blockClient !== false && isClientRole(role)) {
    return forbiddenResponse(options.message || 'Forbidden: Client role does not have access to this operation.');
  }

  if (isSuperAdminRole(role)) {
    return null;
  }

  if (options.adminOnly && !isAdminRole(role)) {
    return forbiddenResponse(options.message || 'Forbidden: Administrator privileges are required.');
  }

  if (options.managementOnly && !isManagementRole(role)) {
    return forbiddenResponse(options.message || 'Forbidden: Management or Administrator privileges are required.');
  }

  if (options.allowedRoles && !options.allowedRoles.includes(role)) {
    return forbiddenResponse(options.message || 'Forbidden: Your role is not authorized for this module.');
  }

  if (isAdminRole(role)) {
    return null;
  }

  const permitted = await rbacService.checkUserPermission(user, action);
  if (!permitted) {
    return forbiddenResponse(
      options.message || `Forbidden: Role "${role}" lacks ${action} permission.`
    );
  }

  return null;
}

