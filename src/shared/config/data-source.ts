import "reflect-metadata";
import { DataSource } from "typeorm";
import { envConfig } from "./env.config";
import { TestModel } from "../../modules/test/models/test.model";
import { UserModel } from "../../modules/auth/models/user.model";
import { CompanyModel } from "../../modules/company/models/company.model";
import { DepartmentModel } from "../../modules/company/models/department.model";
import {
  EmployeeModel,
  AttendanceModel,
  LeaveRequestModel,
  PerformanceReviewModel
} from "../../modules/employee";
import { BranchModel } from "../../modules/branch/models/branch.model";
import { ProjectCategoryModel } from "../../modules/lead/models/project-category.model";
import { CategoryTaglineModel } from "../../modules/lead/models/category-tagline.model";
import { CategoryTemplateFieldModel } from "../../modules/lead/models/category-template-field.model";
import { LeadModel } from "../../modules/lead/models/lead.model";
import { LeadRequirementValueModel } from "../../modules/lead/models/lead-requirement-value.model";
import { DeliverableTemplateModel } from "../../modules/lead/models/deliverable-template.model";
import { LeadDeliverableModel } from "../../modules/lead/models/lead-deliverable.model";
import { ClientModel } from "../../modules/client/models/client.model";
import {
  ProjectModel,
  DisciplineModel,
  ProjectDisciplineModel,
  DrawingTypeModel,
  DrawingModel,
  DrawingRevisionModel,
  DrawingFileModel,
  FolderModel,
  ProjectFileModel,
  MilestoneModel
} from "../../modules/project";
import { RolePermissionModel } from "../../modules/rbac/models/role-permission.model";
import { InvoiceModel } from "../../modules/billing/models/invoice.model";
import { PaymentTransactionModel } from "../../modules/billing/models/payment-transaction.model";
import { OpportunityModel } from "../../modules/lead/models/opportunity.model";
import {
  ClientBriefModel,
  MomModel,
  SiteReportModel,
  MaterialApprovalModel,
  QaqcChecklistModel,
  QaqcAuditModel
} from "../../modules/document/models";
import { VendorModel } from "../../modules/vendor/models/vendor.model";
import { TaskModel } from "../../modules/task/models/task.model";
import { AssetModel, MaterialStockModel } from "../../modules/inventory/models";
import { EquipmentModel, ResourceAllocationModel } from "../../modules/resource/models";

const entitiesList = [
  TestModel, 
  UserModel, 
  CompanyModel, 
  DepartmentModel,
  EmployeeModel, 
  AttendanceModel,
  LeaveRequestModel,
  PerformanceReviewModel,
  BranchModel,
  ClientModel,
  ProjectCategoryModel,
  CategoryTaglineModel,
  CategoryTemplateFieldModel,
  LeadModel,
  LeadRequirementValueModel,
  DeliverableTemplateModel,
  LeadDeliverableModel,
  ProjectModel,
  DisciplineModel,
  ProjectDisciplineModel,
  DrawingTypeModel,
  DrawingModel,
  DrawingRevisionModel,
  DrawingFileModel,
  FolderModel,
  ProjectFileModel,
  RolePermissionModel,
  InvoiceModel,
  PaymentTransactionModel,
  OpportunityModel,
  MilestoneModel,
  ClientBriefModel,
  MomModel,
  SiteReportModel,
  MaterialApprovalModel,
  QaqcChecklistModel,
  QaqcAuditModel,
  VendorModel,
  TaskModel,
  AssetModel,
  MaterialStockModel,
  EquipmentModel,
  ResourceAllocationModel
];

export function createDataSource(): DataSource {
  return new DataSource({
    type: "postgres",
    ...(envConfig.database.url
      ? { url: envConfig.database.url }
      : {
          host: envConfig.database.host,
          port: envConfig.database.port,
          username: envConfig.database.username,
          password: envConfig.database.password,
          database: envConfig.database.database,
        }),
    ssl: envConfig.database.ssl,
    synchronize: true,
    logging: true,
    extra: {
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
    },
    entities: entitiesList,
    migrations: [],
    subscribers: [],
  });
}

export function applyPatches(ds: DataSource) {
  if ((ds as any).__safeGetRepositoryPatched) return;

  const origFindMetadata = (ds as any).findMetadata?.bind(ds);
  (ds as any).findMetadata = function (target: any) {
    const found = origFindMetadata ? origFindMetadata(target) : undefined;
    if (found) return found;
    const targetName = typeof target === 'function' ? target.name : String(target);
    return ds.entityMetadatas.find(
      m => m.name === targetName || m.targetName === targetName || m.tableName === targetName || (typeof m.target === 'function' && m.target.name === targetName)
    );
  };

  const origHasMetadata = ds.hasMetadata.bind(ds);
  (ds as any).hasMetadata = function (target: any) {
    if (origHasMetadata(target)) return true;
    return !!(ds as any).findMetadata(target);
  };

  const origGetMetadata = ds.getMetadata.bind(ds);
  (ds as any).getMetadata = function (target: any) {
    try {
      return origGetMetadata(target);
    } catch {
      const meta = (ds as any).findMetadata(target);
      if (meta) return meta;
      throw new Error(`No metadata for "${typeof target === 'function' ? target.name : target}" was found.`);
    }
  };

  const origGetRepository = ds.getRepository.bind(ds);
  (ds as any).getRepository = function <Entity>(target: any) {
    try {
      return origGetRepository(target);
    } catch (err: any) {
      const meta = (ds as any).findMetadata(target);
      if (meta) {
        return origGetRepository(meta.target as any);
      }
      throw err;
    }
  };

  (ds as any).__safeGetRepositoryPatched = true;
}

const globalRef = global as unknown as {
  AppDataSource: DataSource | undefined;
  AppDataSourceInitPromise?: Promise<DataSource> | null;
};

if (globalRef.AppDataSource) {
  const entityNames = (globalRef.AppDataSource.options.entities as any[])?.map(
    e => (typeof e === 'function' ? e.name : (e as any)?.name)
  ) || [];
  const requiredEntities = [
    'RolePermissionModel',
    'DepartmentModel',
    'InvoiceModel',
    'OpportunityModel',
    'MilestoneModel',
    'ClientBriefModel',
    'MomModel',
    'SiteReportModel',
    'MaterialApprovalModel',
    'AttendanceModel',
    'LeaveRequestModel',
    'PerformanceReviewModel',
    'VendorModel',
    'TaskModel',
    'AssetModel',
    'MaterialStockModel',
    'EquipmentModel',
    'ResourceAllocationModel'
  ];
  const missing = requiredEntities.some(name => !entityNames.includes(name));
  if (missing) {
    console.log('[DataSource] Updating entities list on cached AppDataSource to include new models...');
    try {
      if (globalRef.AppDataSource.isInitialized) {
        globalRef.AppDataSource.destroy();
      }
    } catch {}
    globalRef.AppDataSource = createDataSource();
  }
}

export let AppDataSource: DataSource = globalRef.AppDataSource || createDataSource();
applyPatches(AppDataSource);

if (process.env.NODE_ENV !== "production") {
  globalRef.AppDataSource = AppDataSource;
}

export async function getDataSource(): Promise<DataSource> {
  if (AppDataSource.isInitialized) {
    const hasRolePermission = AppDataSource.entityMetadatas.some(
      m => m.name === 'RolePermissionModel' || m.tableName === 'role_permissions'
    );
    const hasDepartment = AppDataSource.entityMetadatas.some(
      m => m.name === 'DepartmentModel' || m.tableName === 'departments'
    );
    const hasInvoice = AppDataSource.entityMetadatas.some(
      m => m.name === 'InvoiceModel' || m.tableName === 'invoices'
    );
    const hasOpportunity = AppDataSource.entityMetadatas.some(
      m => m.name === 'OpportunityModel' || m.tableName === 'opportunities'
    );
    const hasMilestone = AppDataSource.entityMetadatas.some(
      m => m.name === 'MilestoneModel' || m.tableName === 'milestones'
    );
    const hasMaterialApproval = AppDataSource.entityMetadatas.some(
      m => m.name === 'MaterialApprovalModel' || m.tableName === 'material_approvals'
    );
    const hasAttendance = AppDataSource.entityMetadatas.some(
      m => m.name === 'AttendanceModel' || m.tableName === 'attendance'
    );
    const hasLeave = AppDataSource.entityMetadatas.some(
      m => m.name === 'LeaveRequestModel' || m.tableName === 'leave_requests'
    );
    const hasPerformance = AppDataSource.entityMetadatas.some(
      m => m.name === 'PerformanceReviewModel' || m.tableName === 'performance_reviews'
    );
    const hasVendor = AppDataSource.entityMetadatas.some(
      m => m.name === 'VendorModel' || m.tableName === 'vendors'
    );
    const hasTask = AppDataSource.entityMetadatas.some(
      m => m.name === 'TaskModel' || m.tableName === 'tasks'
    );
    const hasAsset = AppDataSource.entityMetadatas.some(
      m => m.name === 'AssetModel' || m.tableName === 'assets'
    );
    const hasMaterial = AppDataSource.entityMetadatas.some(
      m => m.name === 'MaterialStockModel' || m.tableName === 'materials'
    );
    const hasEquipment = AppDataSource.entityMetadatas.some(
      m => m.name === 'EquipmentModel' || m.tableName === 'equipment'
    );
    const hasResourceAllocation = AppDataSource.entityMetadatas.some(
      m => m.name === 'ResourceAllocationModel' || m.tableName === 'resource_allocations'
    );
    const rolePermissionMeta = AppDataSource.entityMetadatas.find(
      m => m.name === 'RolePermissionModel' || m.tableName === 'role_permissions'
    );
    const hasCompanyIdOnRolePermission = !!rolePermissionMeta?.columns.some(c => c.propertyName === 'companyId');

    if (!hasCompanyIdOnRolePermission || !hasRolePermission || !hasDepartment || !hasInvoice || !hasOpportunity || !hasMilestone || !hasMaterialApproval || !hasAttendance || !hasLeave || !hasPerformance || !hasVendor || !hasTask || !hasAsset || !hasMaterial || !hasEquipment || !hasResourceAllocation) {
      console.log('[DataSource] Re-creating AppDataSource to load new entities / updated columns (RolePermissionModel.companyId etc)...');
      try {
        await AppDataSource.destroy();
      } catch {}
      AppDataSource = createDataSource();
      globalRef.AppDataSource = AppDataSource;
      await AppDataSource.initialize();
      applyPatches(AppDataSource);
    }
  }

  if (!AppDataSource.isInitialized) {
    if (globalRef.AppDataSourceInitPromise) {
      return await globalRef.AppDataSourceInitPromise;
    }

    globalRef.AppDataSourceInitPromise = (async () => {
      try {
        if (!AppDataSource.isInitialized) {
          await AppDataSource.initialize();
        }
        applyPatches(AppDataSource);
        globalRef.AppDataSource = AppDataSource;

        // Ensure all entity metadata targetNames are set to unique tableName to prevent minification-induced cyclic dependency ("Cyclic dependency: 'c'")
        AppDataSource.entityMetadatas.forEach(m => {
          if (m.tableName) {
            (m as any).targetName = m.tableName;
          }
        });

        // Seed default superadmin user if database is empty
        try {
          const userRepo = AppDataSource.getRepository(UserModel);
          const count = await userRepo.count();
          if (count === 0) {
            const bcrypt = require('bcryptjs');
            const hashedPassword = await bcrypt.hash('Admin@123', 10);
            const adminUser = userRepo.create({
              userId: 'superadmin',
              name: 'Sundar Sundram',
              email: 'sundar@sundramarchitects.com',
              role: 'Super Admin',
              password: hashedPassword,
            });
            await userRepo.save(adminUser);
            console.log('[Seed] Default superadmin user seeded successfully.');
          }
        } catch (err) {
          console.error('[Seed] Error seeding default admin user:', err);
        }

        // Seed default company if database has no companies
        try {
          const companyRepo = AppDataSource.getRepository(CompanyModel);
          const companyCount = await companyRepo.count();
          if (companyCount === 0) {
            const bcrypt = require('bcryptjs');
            const hashedPassword = await bcrypt.hash('Admin@123', 10);
            const defaultCompany = companyRepo.create({
              companyId: 'COM-001',
              name: 'Sundram Architects',
              status: 'Active',
              address: 'Chennai, Tamil Nadu, India',
              email: 'sundar@sundramarchitects.com',
              contactPerson: 'Sundar Sundram',
              mobileNumber: '9876543210',
              designation: 'Proprietor',
              gstNo: '33ABCDE1234F1Z0',
              panNo: 'ABCDE1234F',
              password: hashedPassword,
            });
            await companyRepo.save(defaultCompany);
            console.log('[Seed] Default company seeded successfully.');
          }
        } catch (err) {
          console.error('[Seed] Error seeding default company:', err);
        }

        // Seed default RBAC, Departments, Invoices, Opportunities, and Vendors in parallel
        await Promise.allSettled([
          import('../../modules/rbac/services/rbac.service').then(({ RbacService }) => new RbacService().ensureSeeded())
            .catch((err) => console.error('[Seed] Error seeding default RBAC roles and permissions:', err)),
          import('../../modules/company/services/department.service').then(({ DepartmentService }) => new DepartmentService().ensureSeeded())
            .catch((err) => console.error('[Seed] Error seeding default departments:', err)),
          import('../../modules/billing/services/invoice.service').then(({ InvoiceService }) => new InvoiceService().ensureSeeded())
            .catch((err) => console.error('[Seed] Error seeding default invoices:', err)),
          import('../../modules/lead/services/opportunity.service').then(({ OpportunityService }) => new OpportunityService().ensureSeeded())
            .catch((err) => console.error('[Seed] Error seeding default opportunities:', err)),
          import('../../modules/vendor/services/vendor.service').then(({ VendorService }) => new VendorService().ensureSeeded())
            .catch((err) => console.error('[Seed] Error seeding default vendors:', err)),
        ]);

        return AppDataSource;
      } finally {
        globalRef.AppDataSourceInitPromise = null;
      }
    })();

    await globalRef.AppDataSourceInitPromise;
  }

  // Dynamically attach any newly added models without breaking active connections
  if (
    AppDataSource.isInitialized &&
    (!AppDataSource.entityMetadatas.some(m => m.name === 'MaterialApprovalModel' || m.tableName === 'material_approvals') ||
     !AppDataSource.entityMetadatas.some(m => m.name === 'VendorModel' || m.tableName === 'vendors') ||
     !AppDataSource.entityMetadatas.some(m => m.name === 'QaqcChecklistModel' || m.tableName === 'qaqc_checklists') ||
     !AppDataSource.entityMetadatas.some(m => m.name === 'QaqcAuditModel' || m.tableName === 'qaqc_audits'))
  ) {
    try {
      const { getMetadataArgsStorage } = require('typeorm');
      const { EntityMetadataBuilder } = require('typeorm/metadata-builder/EntityMetadataBuilder');
      const builder = new EntityMetadataBuilder(AppDataSource, getMetadataArgsStorage());
      const built = builder.build([MaterialApprovalModel, VendorModel, QaqcChecklistModel, QaqcAuditModel]);
      for (const meta of built) {
        if (!AppDataSource.entityMetadatas.some(m => m.name === meta.name || m.tableName === meta.tableName)) {
          try {
            (meta as any).connection = AppDataSource;
          } catch {
            // connection property is a getter only on EntityMetadata in newer TypeORM
          }
          AppDataSource.entityMetadatas.push(meta);
          if ((AppDataSource as any).entityMetadatasMap) {
            (AppDataSource as any).entityMetadatasMap.set(meta.target, meta);
            (AppDataSource as any).entityMetadatasMap.set(meta.name, meta);
            (AppDataSource as any).entityMetadatasMap.set(meta.tableName, meta);
          }
        }
      }
    } catch (err) {
      console.warn('[DataSource] Failed merging fresh entity metadata:', err);
    }
  }

  return AppDataSource;
}
