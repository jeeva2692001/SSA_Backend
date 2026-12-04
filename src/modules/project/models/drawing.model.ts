import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, JoinColumn } from 'typeorm';
import { ProjectModel } from './project.model';
import { DrawingTypeModel } from './drawing-type.model';

@Entity('drawings')
export class DrawingModel {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar' })
  projectId!: string;

  @ManyToOne(() => ProjectModel, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectModel;

  @Column({ type: 'varchar' })
  disciplineCode!: string; // AR, ST, EL, etc.

  @Column({ type: 'varchar', nullable: true })
  drawingTypeId?: string;

  @ManyToOne(() => DrawingTypeModel, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'drawingTypeId' })
  drawingType?: DrawingTypeModel;

  @Column({ type: 'varchar', unique: true })
  drawingCode!: string; // e.g. "GVR-2026-001-AR-GF-PLN-001" (PERMANENT)

  @Column({ type: 'varchar' })
  drawingTitle!: string;

  @Column({ type: 'varchar' })
  level!: string; // GF, 01, 02, TR, ALL, SITE, B1

  @Column({ type: 'integer', default: 1 })
  sequenceNum!: number;

  @Column({ type: 'varchar', default: 'Draft' })
  status!: string; // Draft, Submitted, Under Review, Revision Required, Approved, Finalised, Issued for Construction, Superseded, Rejected, On Hold, Cancelled, Coordination Required

  @Column({ type: 'varchar', nullable: true })
  subFolder?: string;

  @Column({ type: 'varchar', default: 'R00' })
  currentRevision!: string; // R00, R01, R02

  @Column({ type: 'varchar', nullable: true })
  tagLine?: string; // e.g. "Bedroom Design", "Hall Design", "Kitchen Interior"

  @Column({ type: 'varchar', nullable: true })
  tags?: string;

  @Column({ type: 'varchar', nullable: true })
  tag?: string;

  @Column({ type: 'varchar', nullable: true })
  areaOfUsage?: string; // e.g. "Master Bedroom", "Living Room", "Kitchen", "Whole Campus"

  @Column({ type: 'varchar', nullable: true })
  drawingTypeCode?: string; // e.g. "PLN", "SEC", "ELE", "DET", "PWR", etc.

  @Column({ type: 'varchar', nullable: true })
  preparedBy?: string; // Employee who drafted / authored the drawing

  @Column({ type: 'varchar', nullable: true })
  checkedBy?: string; // Employee who checked the drawing

  @Column({ type: 'varchar', nullable: true })
  approvedBy?: string; // Employee / Director who approved the drawing

  @Column({ type: 'boolean', default: false })
  isTemporary!: boolean;

  @Column({ type: 'boolean', default: false })
  coordinationFlag!: boolean; // Set to true if upstream architecture drawing was revised

  @Column({ type: 'text', nullable: true })
  coordinationNote?: string;

  @Column({ type: 'jsonb', nullable: true })
  approvals?: any;

  @Column({ type: 'jsonb', nullable: true })
  assignedReviewers?: any;

  @Column({ type: 'jsonb', nullable: true })
  assignedReviewer?: any;

  @Column({ type: 'varchar', nullable: true })
  reviewStage?: string;

  @Column({ type: 'varchar', nullable: true })
  reviewPriority?: string;

  @Column({ type: 'varchar', nullable: true })
  reviewDueDate?: string;

  @Column({ type: 'text', nullable: true })
  reviewNotes?: string;

  @Column({ type: 'varchar', nullable: true })
  reviewedBy?: string;

  @Column({ type: 'varchar', nullable: true })
  reviewedAt?: string;

  @Column({ type: 'boolean', default: false })
  disciplineLeadApproved?: boolean;

  @Column({ type: 'varchar', nullable: true })
  disciplineLeadApprovedBy?: string;

  @Column({ type: 'varchar', nullable: true })
  disciplineLeadApprovedAt?: string;

  @Column({ type: 'boolean', default: false })
  pmApproved?: boolean;

  @Column({ type: 'varchar', nullable: true })
  pmApprovedBy?: string;

  @Column({ type: 'varchar', nullable: true })
  pmApprovedAt?: string;

  @Column({ type: 'jsonb', nullable: true })
  reviewHistory?: any;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
