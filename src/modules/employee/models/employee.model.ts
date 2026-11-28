import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

@Entity('employees')
@Index(['companyId', 'employeeId'], { unique: true })
export class EmployeeModel {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar' })
  employeeId!: string;

  @Column({ type: 'varchar' })
  name!: string;

  @Column({ type: 'varchar' })
  email!: string;

  @Column({ type: 'varchar' })
  phone!: string;

  @Column({ type: 'varchar' })
  department!: string;

  @Column({ type: 'varchar' })
  designation!: string;

  @Column({ type: 'varchar', nullable: true })
  manager?: string;

  @Column({ type: 'varchar' })
  joiningDate!: string;

  @Column({ type: 'varchar', default: 'Active' })
  status!: string;

  @Column({ type: 'varchar' })
  companyId!: string;

  @Column({ type: 'varchar', nullable: true })
  branchId?: string;

  @Column({ type: 'boolean', default: false, nullable: true })
  isDepartmentHead?: boolean;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
