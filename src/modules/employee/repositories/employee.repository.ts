import { getDataSource } from '../../../shared/config/data-source';
import { EmployeeModel } from '../models/employee.model';
import { Repository } from 'typeorm';

export class EmployeeRepository {
  private async getRepository(): Promise<Repository<EmployeeModel>> {
    const dataSource = await getDataSource();
    return dataSource.getRepository(EmployeeModel);
  }

  async findAllByCompanyId(companyId: string): Promise<EmployeeModel[]> {
    const repo = await this.getRepository();
    return await repo.find({ where: { companyId }, order: { id: 'ASC' } });
  }

  async findByEmployeeId(employeeId: string, companyId?: string): Promise<EmployeeModel | null> {
    const repo = await this.getRepository();
    if (companyId) {
      return await repo.findOne({ where: { employeeId, companyId } });
    }
    return await repo.findOne({ where: { employeeId } });
  }

  async findByEmailAndCompanyId(email: string, companyId: string): Promise<EmployeeModel | null> {
    const repo = await this.getRepository();
    return await repo.createQueryBuilder('employee')
      .where('TRIM(LOWER(employee.email)) = :email', { email: email.trim().toLowerCase() })
      .andWhere('employee.companyId = :companyId', { companyId })
      .getOne();
  }

  async findByNameAndCompanyId(name: string, companyId: string): Promise<EmployeeModel | null> {
    const repo = await this.getRepository();
    return await repo.createQueryBuilder('employee')
      .where('TRIM(LOWER(employee.name)) = :name', { name: name.trim().toLowerCase() })
      .andWhere('employee.companyId = :companyId', { companyId })
      .getOne();
  }

  async findAllByEmail(email: string): Promise<EmployeeModel[]> {
    const repo = await this.getRepository();
    return await repo.createQueryBuilder('employee')
      .where('TRIM(LOWER(employee.email)) = :email', { email: email.trim().toLowerCase() })
      .getMany();
  }

  async findByEmail(email: string): Promise<EmployeeModel | null> {
    const repo = await this.getRepository();
    return await repo.findOne({ where: { email } });
  }

  async findByName(name: string): Promise<EmployeeModel | null> {
    const repo = await this.getRepository();
    return await repo.createQueryBuilder('employee')
      .where('LOWER(employee.name) = :name', { name: name.trim().toLowerCase() })
      .getOne();
  }

  async createEmployee(employeeData: Partial<EmployeeModel>): Promise<EmployeeModel> {
    const repo = await this.getRepository();
    const employee = repo.create(employeeData);
    return await repo.save(employee);
  }

  async getNextEmployeeId(companyId?: string): Promise<string> {
    const repo = await this.getRepository();
    const employees = companyId
      ? await repo.find({ where: { companyId } })
      : await repo.find();
    let maxNum = 0;
    for (const emp of employees) {
      const match = emp.employeeId.match(/^EMP-(\d+)$/i);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) {
          maxNum = num;
        }
      }
    }
    return `EMP-${String(maxNum + 1).padStart(3, '0')}`;
  }

  async deleteByEmployeeId(employeeId: string, companyId?: string): Promise<boolean> {
    const repo = await this.getRepository();
    const result = companyId
      ? await repo.delete({ employeeId, companyId })
      : await repo.delete({ employeeId });
    return (result.affected ?? 0) > 0;
  }

  async findAllByBranchId(branchId: string): Promise<EmployeeModel[]> {
    const repo = await this.getRepository();
    return await repo.find({ where: { branchId }, order: { id: 'ASC' } });
  }

  async countEmployeesByBranchId(branchId: string): Promise<number> {
    const repo = await this.getRepository();
    return await repo.count({ where: { branchId } });
  }
}
