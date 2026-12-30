import { EquipmentRepository, EquipmentFilterOptions } from '../repositories/equipment.repository';
import { ResourceAllocationRepository, AllocationFilterOptions } from '../repositories/resource-allocation.repository';
import { EquipmentModel, EquipmentCategory } from '../models/equipment.model';
import { ResourceAllocationModel } from '../models/resource-allocation.model';
import { getDataSource } from '../../../shared/config/data-source';
import { EmployeeModel } from '../../employee/models/employee.model';

export interface AvailabilityMemberSummary {
  employeeId: string;
  name: string;
  department?: string;
  designation?: string;
  avatar?: string;
  totalAllocatedHours: number;
  totalAllocationPercentage: number;
  availablePercentage: number;
  availableHours: number;
  status: 'Available' | 'Optimal' | 'Overloaded';
  currentAllocations: {
    allocationId: string;
    projectId?: string;
    projectCode?: string;
    projectName: string;
    percentage: number;
    hours: number;
  }[];
}

export interface EquipmentAvailabilitySummary {
  id: string;
  equipmentCode: string;
  name: string;
  category: string;
  status: string;
  condition: string;
  assignedProjectCode?: string;
  assignedProjectName?: string;
  location?: string;
  dailyCostRate: number;
}

export interface AvailabilityReport {
  overview: {
    totalEmployees: number;
    availableEmployeesCount: number;
    partiallyAllocatedEmployeesCount: number;
    fullyAllocatedEmployeesCount: number;
    overloadedEmployeesCount: number;
    averageLoadFactor: number;
    totalAllocatedHours: number;
    totalCapacityHours: number;
    totalEquipment: number;
    availableEquipmentCount: number;
    inUseEquipmentCount: number;
    maintenanceEquipmentCount: number;
  };
  teamAvailability: AvailabilityMemberSummary[];
  equipmentAvailability: EquipmentAvailabilitySummary[];
}

export class ResourceService {
  private equipmentRepo: EquipmentRepository;
  private allocRepo: ResourceAllocationRepository;

  constructor() {
    this.equipmentRepo = new EquipmentRepository();
    this.allocRepo = new ResourceAllocationRepository();
  }

  // ==========================================
  // EQUIPMENT TRACKING OPERATIONS
  // ==========================================

  async getAllEquipment(
    context: { companyId?: string; branchId?: string | null; role?: string },
    options: { search?: string; category?: string; status?: string; assignedProjectId?: string } = {}
  ): Promise<EquipmentModel[]> {
    const companyId = context.companyId || 'COM-001';
    const filterOptions: EquipmentFilterOptions = {
      companyId: context.role === 'Super Admin' ? undefined : companyId,
      branchId: context.branchId ? context.branchId : undefined,
      search: options.search,
      category: options.category,
      status: options.status,
      assignedProjectId: options.assignedProjectId
    };

    return await this.equipmentRepo.findAll(filterOptions);
  }

  async getEquipmentById(idOrCode: string): Promise<EquipmentModel | null> {
    return await this.equipmentRepo.findByIdOrCode(idOrCode);
  }

  async createEquipment(
    data: Partial<EquipmentModel>,
    context: { companyId?: string; branchId?: string | null }
  ): Promise<EquipmentModel> {
    const nameTrimmed = data.name?.trim() || '';
    if (!nameTrimmed) {
      throw new Error('Equipment Title / Name is required.');
    }
    if (nameTrimmed.length < 2) {
      throw new Error('Equipment Title / Name must be at least 2 characters long.');
    }
    if (nameTrimmed.length > 100) {
      throw new Error('Equipment Title / Name cannot exceed 100 characters.');
    }
    if (!/[a-zA-Z]/.test(nameTrimmed)) {
      throw new Error('Equipment Title / Name must contain letters and cannot be only numeric or special characters.');
    }

    if (data.modelNumber && data.modelNumber.trim()) {
      const modelTrimmed = data.modelNumber.trim();
      if (modelTrimmed.length < 2) {
        throw new Error('Model Number must be at least 2 characters long.');
      }
      if (modelTrimmed.length > 50) {
        throw new Error('Model Number cannot exceed 50 characters.');
      }
      if (!/[a-zA-Z]/.test(modelTrimmed)) {
        throw new Error('Model Number must contain letters and cannot be only numeric or special characters.');
      }
    }

    if (data.serialNumber && data.serialNumber.trim()) {
      const serialTrimmed = data.serialNumber.trim();
      if (serialTrimmed.length < 2) {
        throw new Error('Serial Number must be at least 2 characters long.');
      }
      if (serialTrimmed.length > 50) {
        throw new Error('Serial Number cannot exceed 50 characters.');
      }
      if (!/[a-zA-Z]/.test(serialTrimmed)) {
        throw new Error('Serial Number must contain letters (e.g. SN-88942-CH) and cannot be only numeric or special characters.');
      }
    }

    if (data.location && data.location.trim()) {
      const locTrimmed = data.location.trim();
      if (locTrimmed.length < 2) {
        throw new Error('Location / Office Studio must be at least 2 characters long.');
      }
      if (locTrimmed.length > 100) {
        throw new Error('Location / Office Studio cannot exceed 100 characters.');
      }
      if (!/[a-zA-Z]/.test(locTrimmed)) {
        throw new Error('Location / Office Studio must contain letters (e.g. Chennai HQ - Studio A) and cannot be only numeric or special characters.');
      }
    }

    const today = new Date().toISOString().split('T')[0];
    if (data.warrantyExpiry && data.warrantyExpiry.trim() && data.warrantyExpiry.trim() < today) {
      throw new Error('Warranty Expiry Date cannot be a past date.');
    }

    if (data.maintenanceDue && data.maintenanceDue.trim() && data.maintenanceDue.trim() < today) {
      throw new Error('Next Maintenance Due date cannot be a past date.');
    }

    const companyId = context.companyId || 'COM-001';
    const equipmentCode = data.equipmentCode?.trim() || (await this.equipmentRepo.getNextEquipmentCode(companyId));

    return await this.equipmentRepo.create({
      ...data,
      name: nameTrimmed,
      category: (data.category?.trim() as EquipmentCategory) || 'Other',
      modelNumber: data.modelNumber?.trim() || undefined,
      serialNumber: data.serialNumber?.trim() || undefined,
      location: data.location?.trim() || undefined,
      equipmentCode,
      companyId,
      branchId: data.branchId ?? context.branchId ?? null,
      status: data.status || 'Available',
      condition: data.condition || 'Excellent',
      dailyCostRate: Number(data.dailyCostRate) || 0
    });
  }

  async updateEquipment(
    idOrCode: string,
    data: Partial<EquipmentModel>,
    _context: { companyId?: string }
  ): Promise<EquipmentModel | null> {
    if (data.name !== undefined) {
      const nameTrimmed = data.name.trim();
      if (!nameTrimmed) {
        throw new Error('Equipment Title / Name is required.');
      }
      if (nameTrimmed.length < 2) {
        throw new Error('Equipment Title / Name must be at least 2 characters long.');
      }
      if (nameTrimmed.length > 100) {
        throw new Error('Equipment Title / Name cannot exceed 100 characters.');
      }
      if (!/[a-zA-Z]/.test(nameTrimmed)) {
        throw new Error('Equipment Title / Name must contain letters and cannot be only numeric or special characters.');
      }
      data.name = nameTrimmed;
    }

    if (data.modelNumber !== undefined && data.modelNumber.trim()) {
      const modelTrimmed = data.modelNumber.trim();
      if (modelTrimmed.length < 2) {
        throw new Error('Model Number must be at least 2 characters long.');
      }
      if (modelTrimmed.length > 50) {
        throw new Error('Model Number cannot exceed 50 characters.');
      }
      if (!/[a-zA-Z]/.test(modelTrimmed)) {
        throw new Error('Model Number must contain letters and cannot be only numeric or special characters.');
      }
      data.modelNumber = modelTrimmed;
    }

    if (data.serialNumber !== undefined && data.serialNumber.trim()) {
      const serialTrimmed = data.serialNumber.trim();
      if (serialTrimmed.length < 2) {
        throw new Error('Serial Number must be at least 2 characters long.');
      }
      if (serialTrimmed.length > 50) {
        throw new Error('Serial Number cannot exceed 50 characters.');
      }
      if (!/[a-zA-Z]/.test(serialTrimmed)) {
        throw new Error('Serial Number must contain letters (e.g. SN-88942-CH) and cannot be only numeric or special characters.');
      }
      data.serialNumber = serialTrimmed;
    }

    if (data.location !== undefined && data.location.trim()) {
      const locTrimmed = data.location.trim();
      if (locTrimmed.length < 2) {
        throw new Error('Location / Office Studio must be at least 2 characters long.');
      }
      if (locTrimmed.length > 100) {
        throw new Error('Location / Office Studio cannot exceed 100 characters.');
      }
      if (!/[a-zA-Z]/.test(locTrimmed)) {
        throw new Error('Location / Office Studio must contain letters (e.g. Chennai HQ - Studio A) and cannot be only numeric or special characters.');
      }
      data.location = locTrimmed;
    }

    const today = new Date().toISOString().split('T')[0];
    if (data.warrantyExpiry !== undefined && data.warrantyExpiry.trim() && data.warrantyExpiry.trim() < today) {
      throw new Error('Warranty Expiry Date cannot be a past date.');
    }

    if (data.maintenanceDue !== undefined && data.maintenanceDue.trim() && data.maintenanceDue.trim() < today) {
      throw new Error('Next Maintenance Due date cannot be a past date.');
    }

    return await this.equipmentRepo.update(idOrCode, data);
  }

  async deleteEquipment(idOrCode: string): Promise<boolean> {
    return await this.equipmentRepo.delete(idOrCode);
  }

  // ==========================================
  // RESOURCE ALLOCATION OPERATIONS
  // ==========================================

  private async findConflictingAllocation(
    candidate: {
      companyId: string;
      resourceType: ResourceAllocationModel['resourceType'];
      resourceId?: string;
      resourceName?: string;
      projectId?: string;
      projectCode?: string;
      projectName?: string;
    },
    excludeId?: string
  ): Promise<ResourceAllocationModel | null> {
    const existingAllocations = await this.allocRepo.findAll({
      companyId: candidate.companyId,
      resourceType: candidate.resourceType
    });

    const candidateResId = (candidate.resourceId || '').trim().toLowerCase();
    const candidateResName = (candidate.resourceName || '').trim().toLowerCase();
    const candidateProjId = (candidate.projectId || '').trim().toLowerCase();
    const candidateProjCode = (candidate.projectCode || '').trim().toLowerCase();
    const candidateProjName = (candidate.projectName || '').trim().toLowerCase();

    const resourceIdCandidates = new Set<string>();
    if (candidateResId) resourceIdCandidates.add(candidateResId);

    // For equipment, match by both UUID and equipmentCode
    if (candidate.resourceType === 'Equipment' && candidate.resourceId?.trim()) {
      const equipment = await this.equipmentRepo.findByIdOrCode(candidate.resourceId.trim());
      if (equipment) {
        if (equipment.id) resourceIdCandidates.add(equipment.id.trim().toLowerCase());
        if (equipment.equipmentCode) resourceIdCandidates.add(equipment.equipmentCode.trim().toLowerCase());
      }
    }

    for (const existing of existingAllocations) {
      if (excludeId && existing.id === excludeId) continue;
      if (existing.status === 'Completed') continue;

      const existingResId = (existing.resourceId || '').trim().toLowerCase();
      const existingResName = (existing.resourceName || '').trim().toLowerCase();

      const sameResource =
        resourceIdCandidates.size > 0 && existingResId
          ? resourceIdCandidates.has(existingResId)
          : Boolean(candidateResName && existingResName && candidateResName === existingResName);

      if (!sameResource) continue;

      // Equipment can only have one active/planned allocation at a time
      if (candidate.resourceType === 'Equipment') {
        return existing;
      }

      // Human resources can be split across different projects, but not duplicated on the same project
      const existingProjId = (existing.projectId || '').trim().toLowerCase();
      const existingProjCode = (existing.projectCode || '').trim().toLowerCase();
      const existingProjName = (existing.projectName || '').trim().toLowerCase();

      const sameProject =
        Boolean(candidateProjId && existingProjId && candidateProjId === existingProjId) ||
        Boolean(candidateProjCode && existingProjCode && candidateProjCode === existingProjCode) ||
        Boolean(candidateProjName && existingProjName && candidateProjName === existingProjName);

      if (sameProject) {
        return existing;
      }
    }

    return null;
  }

  async getAllAllocations(
    context: { companyId?: string; branchId?: string | null; role?: string },
    options: {
      search?: string;
      resourceType?: string;
      projectId?: string;
      projectCode?: string;
      resourceId?: string;
      status?: string;
    } = {}
  ): Promise<ResourceAllocationModel[]> {
    const companyId = context.companyId || 'COM-001';
    const filterOptions: AllocationFilterOptions = {
      companyId: context.role === 'Super Admin' ? undefined : companyId,
      branchId: context.branchId ? context.branchId : undefined,
      search: options.search,
      resourceType: options.resourceType,
      projectId: options.projectId,
      projectCode: options.projectCode,
      resourceId: options.resourceId,
      status: options.status
    };

    return await this.allocRepo.findAll(filterOptions);
  }

  async getAllocationById(idOrCode: string): Promise<ResourceAllocationModel | null> {
    return await this.allocRepo.findByIdOrCode(idOrCode);
  }

  async createAllocation(
    data: Partial<ResourceAllocationModel>,
    context: { companyId?: string; branchId?: string | null; userId?: string }
  ): Promise<ResourceAllocationModel> {
    if (!data.resourceName || !data.resourceName.trim()) {
      throw new Error('Resource name is required.');
    }
    if (!data.projectName || !data.projectName.trim()) {
      throw new Error('Project name is required.');
    }
    if (data.startDate && data.endDate && data.endDate.trim() < data.startDate.trim()) {
      throw new Error('End Date cannot precede Start Date.');
    }

    const companyId = context.companyId || 'COM-001';
    const resourceType = data.resourceType || 'Human';
    const targetStatus = data.status || 'Active';

    if (targetStatus !== 'Completed') {
      const conflict = await this.findConflictingAllocation({
        companyId,
        resourceType,
        resourceId: data.resourceId,
        resourceName: data.resourceName,
        projectId: data.projectId,
        projectCode: data.projectCode,
        projectName: data.projectName
      });

      if (conflict) {
        if (resourceType === 'Equipment') {
          throw new Error(
            `"${data.resourceName.trim()}" is already allocated to "${conflict.projectName}" (${conflict.allocationCode}). Remove or complete the existing allocation before reassigning.`
          );
        }
        throw new Error(
          `"${data.resourceName.trim()}" is already allocated to "${conflict.projectName}" (${conflict.allocationCode}). Duplicate allocations are not allowed.`
        );
      }
    }

    let allocationCode = data.allocationCode?.trim();
    if (!allocationCode) {
      allocationCode = await this.allocRepo.getNextAllocationCode(companyId);
    } else {
      const existing = await this.allocRepo.findByIdOrCode(allocationCode);
      if (existing) {
        allocationCode = await this.allocRepo.getNextAllocationCode(companyId);
      }
    }

    const allocation = await this.allocRepo.create({
      ...data,
      allocationCode,
      companyId,
      branchId: data.branchId ?? context.branchId ?? null,
      allocationPercentage: Number(data.allocationPercentage) || 100,
      weeklyHours: Number(data.weeklyHours) || 40,
      budgetAllocation: Number(data.budgetAllocation) || 0,
      costRate: Number(data.costRate) || 0,
      status: targetStatus,
      createdBy: context.userId
    });

    // If allocating equipment, auto-sync equipment status to 'In Use'
    if (resourceType === 'Equipment' && data.resourceId) {
      try {
        await this.equipmentRepo.update(data.resourceId, {
          status: 'In Use',
          assignedProjectId: data.projectId,
          assignedProjectCode: data.projectCode,
          assignedProjectName: data.projectName
        });
      } catch (err) {
        console.warn('[ResourceService] Could not sync equipment status:', err);
      }
    }

    return allocation;
  }

  async updateAllocation(
    idOrCode: string,
    data: Partial<ResourceAllocationModel>,
    context: { companyId?: string }
  ): Promise<ResourceAllocationModel | null> {
    const existing = await this.allocRepo.findByIdOrCode(idOrCode);
    if (!existing) return null;
    const effectiveStart = data.startDate ?? existing.startDate;
    const effectiveEnd = data.endDate ?? existing.endDate;
    if (effectiveStart && effectiveEnd && effectiveEnd.trim() < effectiveStart.trim()) {
      throw new Error('End Date cannot precede Start Date.');
    }

    const effectiveStatus = data.status ?? existing.status;
    const effectiveResourceType = data.resourceType ?? existing.resourceType;
    const effectiveResourceName = data.resourceName ?? existing.resourceName;

    if (effectiveStatus !== 'Completed') {
      const conflict = await this.findConflictingAllocation(
        {
          companyId: existing.companyId || context.companyId || 'COM-001',
          resourceType: effectiveResourceType,
          resourceId: data.resourceId ?? existing.resourceId,
          resourceName: effectiveResourceName,
          projectId: data.projectId ?? existing.projectId,
          projectCode: data.projectCode ?? existing.projectCode,
          projectName: data.projectName ?? existing.projectName
        },
        existing.id
      );

      if (conflict) {
        if (effectiveResourceType === 'Equipment') {
          throw new Error(
            `"${effectiveResourceName}" is already allocated to "${conflict.projectName}" (${conflict.allocationCode}). Remove or complete the existing allocation before reassigning.`
          );
        }
        throw new Error(
          `"${effectiveResourceName}" is already allocated to "${conflict.projectName}" (${conflict.allocationCode}). Duplicate allocations are not allowed.`
        );
      }
    }

    const updated = await this.allocRepo.update(idOrCode, data);

    // If equipment allocation changed status to Completed, release equipment
    if (updated && updated.resourceType === 'Equipment' && data.status === 'Completed' && updated.resourceId) {
      try {
        await this.equipmentRepo.update(updated.resourceId, {
          status: 'Available',
          assignedProjectId: undefined,
          assignedProjectCode: undefined,
          assignedProjectName: undefined
        });
      } catch (err) {
        console.warn('[ResourceService] Could not release equipment:', err);
      }
    }

    return updated;
  }

  async deleteAllocation(idOrCode: string): Promise<boolean> {
    const alloc = await this.allocRepo.findByIdOrCode(idOrCode);
    if (!alloc) return false;

    // Release equipment if it was assigned
    if (alloc.resourceType === 'Equipment' && alloc.resourceId) {
      try {
        await this.equipmentRepo.update(alloc.resourceId, {
          status: 'Available',
          assignedProjectId: undefined,
          assignedProjectCode: undefined,
          assignedProjectName: undefined
        });
      } catch (err) {
        console.warn('[ResourceService] Could not release equipment on delete:', err);
      }
    }

    return await this.allocRepo.delete(idOrCode);
  }

  // ==========================================
  // AVAILABILITY TRACKING & INSIGHTS
  // ==========================================

  async getAvailabilityReport(
    context: { companyId?: string; branchId?: string | null; role?: string }
  ): Promise<AvailabilityReport> {
    const companyId = context.companyId || 'COM-001';

    // 1. Fetch active employees
    const dataSource = await getDataSource();
    let employees: EmployeeModel[] = [];
    try {
      const empRepo = dataSource.getRepository(EmployeeModel);
      employees = await empRepo.find({
        where: context.role === 'Super Admin' ? {} : { companyId },
        order: { name: 'ASC' }
      });
    } catch (err) {
      console.warn('[ResourceService] Failed to load employees for availability:', err);
    }

    // 2. Fetch active allocations
    const activeAllocations = await this.allocRepo.findAll({
      companyId: context.role === 'Super Admin' ? undefined : companyId,
      status: 'Active'
    });

    // 3. Fetch equipment
    const allEquipment = await this.equipmentRepo.findAll({
      companyId: context.role === 'Super Admin' ? undefined : companyId
    });

    // 4. Map employee availability
    const teamAvailability: AvailabilityMemberSummary[] = employees.map((emp) => {
      // Find allocations matching this employee by ID or name
      const empAllocations = activeAllocations.filter(
        (a) =>
          a.resourceType === 'Human' &&
          (a.resourceId === emp.employeeId ||
           a.resourceId === String(emp.id) ||
           a.resourceName.toLowerCase().trim() === emp.name.toLowerCase().trim())
      );

      const totalAllocatedHours = empAllocations.reduce((sum, a) => sum + (Number(a.weeklyHours) || 0), 0);
      const totalAllocationPercentage = empAllocations.reduce(
        (sum, a) => sum + (Number(a.allocationPercentage) || 0),
        0
      );

      const availablePercentage = Math.max(0, 100 - totalAllocationPercentage);
      const availableHours = Math.max(0, 40 - totalAllocatedHours);

      let status: 'Available' | 'Optimal' | 'Overloaded' = 'Available';
      if (totalAllocationPercentage > 100 || totalAllocatedHours > 40) {
        status = 'Overloaded';
      } else if (totalAllocationPercentage >= 80) {
        status = 'Optimal';
      } else {
        status = 'Available';
      }

      return {
        employeeId: emp.employeeId || String(emp.id),
        name: emp.name,
        department: emp.department || 'General',
        designation: emp.designation || 'Staff',
        totalAllocatedHours,
        totalAllocationPercentage,
        availablePercentage,
        availableHours,
        status,
        currentAllocations: empAllocations.map((a) => ({
          allocationId: a.allocationCode || a.id,
          projectId: a.projectId,
          projectCode: a.projectCode,
          projectName: a.projectName,
          percentage: Number(a.allocationPercentage) || 0,
          hours: Number(a.weeklyHours) || 0
        }))
      };
    });

    // 5. Map equipment availability
    const equipmentAvailability: EquipmentAvailabilitySummary[] = allEquipment.map((eq) => ({
      id: eq.id,
      equipmentCode: eq.equipmentCode,
      name: eq.name,
      category: eq.category,
      status: eq.status,
      condition: eq.condition,
      assignedProjectCode: eq.assignedProjectCode,
      assignedProjectName: eq.assignedProjectName,
      location: eq.location,
      dailyCostRate: Number(eq.dailyCostRate) || 0
    }));

    // 6. Aggregate metrics
    const totalEmployees = teamAvailability.length;
    const availableEmployeesCount = teamAvailability.filter((m) => m.status === 'Available').length;
    const fullyAllocatedEmployeesCount = teamAvailability.filter((m) => m.status === 'Optimal').length;
    const overloadedEmployeesCount = teamAvailability.filter((m) => m.status === 'Overloaded').length;
    const partiallyAllocatedEmployeesCount = teamAvailability.filter(
      (m) => m.status === 'Available' && m.totalAllocationPercentage > 0
    ).length;

    const totalAllocatedHours = teamAvailability.reduce((sum, m) => sum + m.totalAllocatedHours, 0);
    const totalCapacityHours = totalEmployees * 40;
    const averageLoadFactor = totalEmployees > 0
      ? Math.round(teamAvailability.reduce((sum, m) => sum + m.totalAllocationPercentage, 0) / totalEmployees)
      : 0;

    const totalEquipment = equipmentAvailability.length;
    const availableEquipmentCount = equipmentAvailability.filter((e) => e.status === 'Available').length;
    const inUseEquipmentCount = equipmentAvailability.filter((e) => e.status === 'In Use').length;
    const maintenanceEquipmentCount = equipmentAvailability.filter((e) => e.status === 'Under Maintenance').length;

    return {
      overview: {
        totalEmployees,
        availableEmployeesCount,
        partiallyAllocatedEmployeesCount,
        fullyAllocatedEmployeesCount,
        overloadedEmployeesCount,
        averageLoadFactor,
        totalAllocatedHours,
        totalCapacityHours,
        totalEquipment,
        availableEquipmentCount,
        inUseEquipmentCount,
        maintenanceEquipmentCount
      },
      teamAvailability,
      equipmentAvailability
    };
  }
}
