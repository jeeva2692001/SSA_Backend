import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

@Entity('project_categories')
@Index(['companyId', 'code'])
export class ProjectCategoryModel {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar' })
  code!: string; // e.g. "RESIDENTIAL", "HOSPITAL", "SCHOOL"

  @Column({ type: 'varchar' })
  name!: string; // e.g. "Residential"

  @Column({ type: 'varchar', nullable: true })
  companyId?: string | null; // null for system seeded categories, company-scoped for custom categories

  @Column({ type: 'text', nullable: true })
  description?: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
