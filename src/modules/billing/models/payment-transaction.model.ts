import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity('payment_transactions')
export class PaymentTransactionModel {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar' })
  invoiceId!: string;

  @Column({ type: 'varchar', nullable: true })
  invoiceNumber?: string;

  @Column({ type: 'varchar', nullable: true })
  projectId?: string;

  @Column({ type: 'varchar', nullable: true })
  projectName?: string;

  @Column({ type: 'varchar', nullable: true })
  clientId?: string;

  @Column({ type: 'varchar', nullable: true })
  clientName?: string;

  @Column({ type: 'varchar', nullable: true })
  companyId?: string;

  @Column({ type: 'varchar', nullable: true })
  branchId?: string;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  amount!: number;

  @Column({ type: 'varchar' })
  paymentDate!: string; // YYYY-MM-DD

  @Column({ type: 'varchar', default: 'Bank Transfer' })
  paymentMethod!: string; // 'Bank Transfer' | 'NEFT/RTGS' | 'UPI' | 'Cheque' | 'Cash' | 'Card'

  @Column({ type: 'varchar', nullable: true })
  referenceNumber?: string;

  @Column({ type: 'varchar', nullable: true })
  recordedBy?: string;

  @Column({ type: 'text', nullable: true })
  notes?: string;

  @CreateDateColumn()
  createdAt!: Date;
}
