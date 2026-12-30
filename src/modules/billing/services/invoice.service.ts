import { InvoiceRepository } from '../repositories/invoice.repository';
import { InvoiceModel } from '../models/invoice.model';
import { PaymentTransactionModel } from '../models/payment-transaction.model';
import { getDataSource } from '../../../shared/config/data-source';
import { ProjectModel } from '../../project/models/project.model';
import { ClientModel } from '../../client/models/client.model';

export type PaymentStatus = 'Draft' | 'Pending' | 'Partially Paid' | 'Paid' | 'Overdue';

export interface RecordPaymentInput {
  amount: number;
  paymentDate?: string;
  paymentMethod?: string;
  referenceNumber?: string;
  notes?: string;
  recordedBy?: string;
}

const roundMoney = (val: any): number => {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
};

const todayIso = (): string => new Date().toISOString().split('T')[0];

export class InvoiceService {
  private invoiceRepo: InvoiceRepository;

  constructor() {
    this.invoiceRepo = new InvoiceRepository();
  }

  public computePaymentStatus(
    billingAmount: number,
    collectionAmount: number,
    dueDate?: string | null,
    requestedStatus?: string | null
  ): PaymentStatus {
    const billing = roundMoney(billingAmount);
    const collected = roundMoney(collectionAmount);

    if (billing < 0) {
      throw new Error('Amount to be collected cannot be negative.');
    }
    if (collected < 0) {
      throw new Error('Amount received cannot be negative.');
    }
    if (billing > 0 && collected > billing) {
      throw new Error('Amount received cannot exceed the total amount to be collected.');
    }

    if (requestedStatus === 'Draft' && collected === 0) {
      return 'Draft';
    }
    if (billing > 0 && collected >= billing) {
      return 'Paid';
    }
    if (collected > 0 && collected < billing) {
      return 'Partially Paid';
    }

    const cleanDue = (dueDate || '').trim();
    if (cleanDue && cleanDue < todayIso() && billing > 0) {
      return 'Overdue';
    }
    return 'Pending';
  }

  public enrichInvoice<T extends InvoiceModel>(inv: T): T & {
    pendingAmount: number;
    collectionPercent: number;
    isOverdue: boolean;
  } {
    const billing = roundMoney(inv.billingAmount);
    const collected = roundMoney(inv.collectionAmount);
    const pendingAmount = Math.max(0, roundMoney(billing - collected));
    const collectionPercent = billing > 0 ? Math.min(100, Math.round((collected / billing) * 1000) / 10) : 0;
    const isOverdue = Boolean(
      inv.dueDate &&
      inv.dueDate < todayIso() &&
      pendingAmount > 0 &&
      inv.status !== 'Draft'
    );
    return {
      ...inv,
      billingAmount: billing,
      collectionAmount: collected,
      pendingAmount,
      collectionPercent,
      isOverdue,
    };
  }

  private async generateNextInvoiceNumber(companyId?: string): Promise<string> {
    const year = new Date().getFullYear();
    const baseCount = await this.invoiceRepo.count(companyId);
    let seq = baseCount + 1;
    for (let attempt = 0; attempt < 25; attempt++) {
      const candidate = `INV-${year}-${String(seq + attempt).padStart(3, '0')}`;
      const exists = await this.invoiceRepo.findByInvoiceNumber(candidate);
      if (!exists) return candidate;
    }
    return `INV-${year}-${Date.now().toString().slice(-5)}`;
  }

  async getAllInvoices(companyId?: string, branchId?: string | null): Promise<InvoiceModel[]> {
    const invoices = await this.invoiceRepo.findAll(companyId, branchId);
    const today = todayIso();

    // Auto-transition any unpaid 'Pending' invoice past its due date to 'Overdue'
    for (const inv of invoices) {
      const billing = roundMoney(inv.billingAmount);
      const collected = roundMoney(inv.collectionAmount);
      if (
        inv.status === 'Pending' &&
        billing > 0 &&
        collected === 0 &&
        inv.dueDate &&
        inv.dueDate < today
      ) {
        inv.status = 'Overdue';
        try {
          await this.invoiceRepo.save(inv);
        } catch {
          // Non-fatal sync if concurrent write occurs
        }
      }
    }

    return invoices.map(inv => this.enrichInvoice(inv));
  }

  async getInvoiceById(id: string): Promise<(InvoiceModel & { transactions?: PaymentTransactionModel[] }) | null> {
    const inv = await this.invoiceRepo.findById(id);
    if (!inv) return null;
    const computedStatus = this.computePaymentStatus(inv.billingAmount, inv.collectionAmount, inv.dueDate, inv.status);
    if (computedStatus !== inv.status) {
      inv.status = computedStatus;
      try {
        await this.invoiceRepo.save(inv);
      } catch {}
    }
    const transactions = await this.invoiceRepo.findTransactionsByInvoiceId(inv.id);
    return {
      ...this.enrichInvoice(inv),
      transactions
    };
  }

  async createInvoice(data: Partial<InvoiceModel>, recordedBy?: string): Promise<InvoiceModel> {
    const title = (data.title || '').trim();
    if (!title) {
      throw new Error('Payment / Invoice title is required.');
    }

    const billingAmount = roundMoney(data.billingAmount);
    const collectionAmount = roundMoney(data.collectionAmount);
    if (billingAmount <= 0) {
      throw new Error('Amount to be collected must be greater than zero.');
    }

    const status = this.computePaymentStatus(billingAmount, collectionAmount, data.dueDate, data.status);

    let resolvedProjectName = data.projectName?.trim() || undefined;
    let resolvedClientName = data.clientName?.trim() || undefined;
    if ((data.projectId && !resolvedProjectName) || (data.clientId && !resolvedClientName)) {
      try {
        const ds = await getDataSource();
        if (data.projectId && !resolvedProjectName) {
          const prj = await ds.getRepository(ProjectModel).findOne({ where: { id: data.projectId } });
          if (prj) resolvedProjectName = prj.projectName;
        }
        if (data.clientId && !resolvedClientName) {
          const cli = await ds.getRepository(ClientModel).findOne({ where: { id: data.clientId } });
          if (cli) resolvedClientName = cli.clientName || cli.company;
        }
      } catch {}
    }

    const invoiceNumber = (data.invoiceNumber || '').trim() || await this.generateNextInvoiceNumber(data.companyId);
    const issueDate = (data.issueDate || '').trim() || todayIso();
    const paymentDate = collectionAmount > 0 ? ((data.paymentDate || '').trim() || todayIso()) : (data.paymentDate || undefined);

    const created = await this.invoiceRepo.create({
      ...data,
      title,
      invoiceNumber,
      projectName: resolvedProjectName,
      clientName: resolvedClientName,
      billingAmount,
      collectionAmount,
      status,
      issueDate,
      paymentDate,
    });

    if (collectionAmount > 0) {
      await this.invoiceRepo.createTransaction({
        invoiceId: created.id,
        invoiceNumber: created.invoiceNumber,
        projectId: created.projectId,
        projectName: created.projectName,
        clientId: created.clientId,
        clientName: created.clientName,
        companyId: created.companyId,
        branchId: created.branchId,
        amount: collectionAmount,
        paymentDate: paymentDate || todayIso(),
        paymentMethod: data.lastPaymentMethod || 'Bank Transfer',
        referenceNumber: data.lastPaymentReference || undefined,
        recordedBy,
        notes: 'Initial collection recorded at invoice creation'
      });
    }

    return this.enrichInvoice(created);
  }

  async updateInvoice(id: string, data: Partial<InvoiceModel>): Promise<InvoiceModel | null> {
    const existing = await this.invoiceRepo.findById(id);
    if (!existing) return null;

    if (data.title !== undefined && !String(data.title || '').trim()) {
      throw new Error('Payment / Invoice title cannot be empty.');
    }

    const nextBilling = data.billingAmount !== undefined ? roundMoney(data.billingAmount) : roundMoney(existing.billingAmount);
    const nextCollection = data.collectionAmount !== undefined ? roundMoney(data.collectionAmount) : roundMoney(existing.collectionAmount);
    if (nextBilling <= 0) {
      throw new Error('Amount to be collected must be greater than zero.');
    }

    const nextDueDate = data.dueDate !== undefined ? data.dueDate : existing.dueDate;
    const requestedStatus = data.status !== undefined ? data.status : existing.status;
    const computedStatus = this.computePaymentStatus(nextBilling, nextCollection, nextDueDate, requestedStatus);

    const allowedUpdates: Partial<InvoiceModel> = {};
    if (data.title !== undefined) allowedUpdates.title = data.title.trim();
    if (data.projectId !== undefined) allowedUpdates.projectId = data.projectId;
    if (data.projectName !== undefined) allowedUpdates.projectName = data.projectName;
    if (data.clientId !== undefined) allowedUpdates.clientId = data.clientId;
    if (data.clientName !== undefined) allowedUpdates.clientName = data.clientName;
    if (data.milestoneId !== undefined) allowedUpdates.milestoneId = data.milestoneId;
    if (data.milestoneTitle !== undefined) allowedUpdates.milestoneTitle = data.milestoneTitle;
    if (data.issueDate !== undefined) allowedUpdates.issueDate = data.issueDate;
    if (data.dueDate !== undefined) allowedUpdates.dueDate = data.dueDate;
    if (data.paymentDate !== undefined) allowedUpdates.paymentDate = data.paymentDate;
    if (data.paymentTerms !== undefined) allowedUpdates.paymentTerms = data.paymentTerms;
    if (data.lastPaymentMethod !== undefined) allowedUpdates.lastPaymentMethod = data.lastPaymentMethod;
    if (data.lastPaymentReference !== undefined) allowedUpdates.lastPaymentReference = data.lastPaymentReference;
    if (data.notes !== undefined) allowedUpdates.notes = data.notes;

    Object.assign(existing, allowedUpdates, {
      billingAmount: nextBilling,
      collectionAmount: nextCollection,
      status: computedStatus,
    });

    if (computedStatus === 'Paid' && !existing.paymentDate) {
      existing.paymentDate = todayIso();
    }

    const saved = await this.invoiceRepo.save(existing);
    return this.enrichInvoice(saved);
  }

  async recordPayment(invoiceId: string, input: RecordPaymentInput): Promise<{
    invoice: InvoiceModel;
    transaction: PaymentTransactionModel;
  } | null> {
    const existing = await this.invoiceRepo.findById(invoiceId);
    if (!existing) return null;

    const amount = roundMoney(input.amount);
    if (amount <= 0) {
      throw new Error('Received payment amount must be greater than zero.');
    }

    const billing = roundMoney(existing.billingAmount);
    const currentCollected = roundMoney(existing.collectionAmount);
    const remaining = Math.max(0, roundMoney(billing - currentCollected));

    if (remaining <= 0) {
      throw new Error('This invoice is already fully paid with no pending collection balance.');
    }
    if (amount > remaining) {
      throw new Error(`Received amount (${amount}) exceeds the pending balance (${remaining}).`);
    }

    const payDate = (input.paymentDate || '').trim() || todayIso();
    const payMethod = (input.paymentMethod || '').trim() || 'Bank Transfer';
    const refNo = (input.referenceNumber || '').trim() || undefined;

    const transaction = await this.invoiceRepo.createTransaction({
      invoiceId: existing.id,
      invoiceNumber: existing.invoiceNumber,
      projectId: existing.projectId,
      projectName: existing.projectName,
      clientId: existing.clientId,
      clientName: existing.clientName,
      companyId: existing.companyId,
      branchId: existing.branchId,
      amount,
      paymentDate: payDate,
      paymentMethod: payMethod,
      referenceNumber: refNo,
      recordedBy: input.recordedBy,
      notes: input.notes?.trim() || undefined
    });

    const newCollected = roundMoney(currentCollected + amount);
    existing.collectionAmount = newCollected;
    existing.paymentDate = payDate;
    existing.lastPaymentMethod = payMethod;
    existing.lastPaymentReference = refNo;
    existing.status = this.computePaymentStatus(billing, newCollected, existing.dueDate, 'Pending');

    const savedInvoice = await this.invoiceRepo.save(existing);
    return {
      invoice: this.enrichInvoice(savedInvoice),
      transaction
    };
  }

  async getAllTransactions(companyId?: string, branchId?: string | null): Promise<PaymentTransactionModel[]> {
    return await this.invoiceRepo.findAllTransactions(companyId, branchId);
  }

  async deleteInvoice(id: string): Promise<boolean> {
    const existing = await this.invoiceRepo.findById(id);
    if (!existing) return false;
    return await this.invoiceRepo.delete(existing.id);
  }

  async getRevenueAnalytics(companyId?: string, branchId?: string | null) {
    const invoices = await this.getAllInvoices(companyId, branchId);

    // Group invoices by month (last 6 months or based on data)
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    
    // Build a chronological list of recent 6 calendar months
    const now = new Date();
    const recentMonths: { key: string; label: string; year: number; monthIdx: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      recentMonths.push({
        key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
        label: monthNames[d.getMonth()],
        year: d.getFullYear(),
        monthIdx: d.getMonth()
      });
    }

    const monthMap: Record<string, { month: string; billing: number; collection: number; pipeline: number }> = {};
    recentMonths.forEach(m => {
      monthMap[m.key] = {
        month: m.label,
        billing: 0,
        collection: 0,
        pipeline: 0
      };
    });

    let totalBilling = 0;
    let totalCollection = 0;
    let pendingCount = 0;
    let partialCount = 0;
    let overdueCount = 0;
    let paidCount = 0;
    let draftCount = 0;
    let overdueAmount = 0;
    let pendingCollectionAmount = 0;

    invoices.forEach(inv => {
      const bAmt = roundMoney(inv.billingAmount);
      const cAmt = roundMoney(inv.collectionAmount);
      const pendingAmt = Math.max(0, roundMoney(bAmt - cAmt));
      totalBilling += bAmt;
      totalCollection += cAmt;

      if (inv.status === 'Paid') paidCount++;
      else if (inv.status === 'Partially Paid') {
        partialCount++;
        pendingCollectionAmount += pendingAmt;
      } else if (inv.status === 'Overdue') {
        overdueCount++;
        overdueAmount += pendingAmt;
        pendingCollectionAmount += pendingAmt;
      } else if (inv.status === 'Draft') {
        draftCount++;
      } else {
        pendingCount++;
        pendingCollectionAmount += pendingAmt;
      }

      const dateStr = inv.issueDate || '';
      const parts = dateStr.split('-');
      if (parts.length >= 2) {
        const key = `${parts[0]}-${parts[1]}`;
        if (monthMap[key]) {
          monthMap[key].billing += bAmt;
          monthMap[key].collection += cAmt;
        } else {
          // If invoice is outside recent 6 months, find matching month name
          const monthIndex = parseInt(parts[1], 10) - 1;
          const matchRecent = recentMonths.find(m => m.monthIdx === monthIndex);
          if (matchRecent && monthMap[matchRecent.key]) {
            monthMap[matchRecent.key].billing += bAmt;
            monthMap[matchRecent.key].collection += cAmt;
          }
        }
      }
    });

    // Populate pipeline based on pending billing + active run-rate
    const revenueAnalytics = recentMonths.map(m => {
      const entry = monthMap[m.key];
      const pendingThisMonth = Math.max(0, entry.billing - entry.collection);
      entry.pipeline = Math.round(entry.billing * 1.25 + pendingThisMonth);
      return entry;
    });

    const outstandingAmount = Math.max(0, roundMoney(totalBilling - totalCollection));
    const collectionRate = totalBilling > 0 ? Math.round((totalCollection / totalBilling) * 1000) / 10 : 0;

    return {
      revenueAnalytics,
      summary: {
        totalBilling,
        totalCollection,
        outstandingAmount,
        collectionRate,
        pendingCollectionAmount,
        overdueAmount,
        pendingCollectionCount: pendingCount + partialCount + overdueCount,
        statusCounts: {
          pending: pendingCount,
          partiallyPaid: partialCount,
          overdue: overdueCount,
          paid: paidCount,
          draft: draftCount,
          total: invoices.length
        }
      }
    };
  }

  async ensureSeeded(): Promise<void> {
    const count = await this.invoiceRepo.count();
    if (count > 0) return;

    console.log('[Seed] Seeding live Billing & Invoicing records...');
    const ds = await getDataSource();
    const projectRepo = ds.getRepository(ProjectModel);
    const clientRepo = ds.getRepository(ClientModel);

    const projects = await projectRepo.find();
    const clients = await clientRepo.find();

    const sampleProj1 = projects[0]?.projectName || 'GVR Sky Villas';
    const sampleProj1Id = projects[0]?.id;
    const sampleProj2 = projects[1]?.projectName || 'Aura Commercial Hub';
    const sampleProj2Id = projects[1]?.id;
    const sampleClient1 = clients[0]?.clientName || 'Prestige Urban Developers';
    const sampleClient1Id = clients[0]?.id;
    const sampleClient2 = clients[1]?.clientName || 'Brigade Enterprises Ltd';
    const sampleClient2Id = clients[1]?.id;

    const now = new Date();
    const getMonthDate = (monthsAgo: number, day: number = 15) => {
      const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, day);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    const seedInvoices: Partial<InvoiceModel>[] = [
      {
        invoiceNumber: 'INV-2026-001',
        projectId: sampleProj1Id,
        projectName: sampleProj1,
        clientId: sampleClient1Id,
        clientName: sampleClient1,
        companyId: 'COM-001',
        title: 'Milestone 1: Concept Masterplan & Zoning Approvals',
        billingAmount: 6200000,
        collectionAmount: 5800000,
        status: 'Partially Paid',
        issueDate: getMonthDate(5, 10),
        dueDate: getMonthDate(5, 25),
        paymentDate: getMonthDate(5, 22),
        notes: 'Initial schematic architectural layout released and accepted.'
      },
      {
        invoiceNumber: 'INV-2026-002',
        projectId: sampleProj1Id,
        projectName: sampleProj1,
        clientId: sampleClient1Id,
        clientName: sampleClient1,
        companyId: 'COM-001',
        title: 'Milestone 2: Schematic Design & 3D Render Signoff',
        billingAmount: 7800000,
        collectionAmount: 7200000,
        status: 'Partially Paid',
        issueDate: getMonthDate(4, 12),
        dueDate: getMonthDate(4, 27),
        paymentDate: getMonthDate(4, 24),
        notes: 'Elevations, schematic MEP layouts, and facade rendering signoffs.'
      },
      {
        invoiceNumber: 'INV-2026-003',
        projectId: sampleProj2Id,
        projectName: sampleProj2,
        clientId: sampleClient2Id,
        clientName: sampleClient2,
        companyId: 'COM-001',
        title: 'Milestone 3: Structural Coordination & Design Development',
        billingAmount: 9500000,
        collectionAmount: 8900000,
        status: 'Partially Paid',
        issueDate: getMonthDate(3, 14),
        dueDate: getMonthDate(3, 29),
        paymentDate: getMonthDate(3, 27),
        notes: 'Full discipline structural clash-detection and foundation specifications.'
      },
      {
        invoiceNumber: 'INV-2026-004',
        projectId: sampleProj1Id,
        projectName: sampleProj1,
        clientId: sampleClient1Id,
        clientName: sampleClient1,
        companyId: 'COM-001',
        title: 'Milestone 4: Working Drawings & Municipal Statutory Submission',
        billingAmount: 8200000,
        collectionAmount: 8000000,
        status: 'Paid',
        issueDate: getMonthDate(2, 10),
        dueDate: getMonthDate(2, 25),
        paymentDate: getMonthDate(2, 23),
        notes: 'Clearance drawings submitted to local development planning authority.'
      },
      {
        invoiceNumber: 'INV-2026-005',
        projectId: sampleProj2Id,
        projectName: sampleProj2,
        clientId: sampleClient2Id,
        clientName: sampleClient2,
        companyId: 'COM-001',
        title: 'Milestone 5: Tender Package Release & MEP Contractor Verification',
        billingAmount: 11000000,
        collectionAmount: 10200000,
        status: 'Partially Paid',
        issueDate: getMonthDate(1, 15),
        dueDate: getMonthDate(1, 30),
        paymentDate: getMonthDate(1, 28),
        notes: 'Bill of quantities, vendor packages, and tender documentation package.'
      },
      {
        invoiceNumber: 'INV-2026-006',
        projectId: sampleProj1Id,
        projectName: sampleProj1,
        clientId: sampleClient1Id,
        clientName: sampleClient1,
        companyId: 'COM-001',
        title: 'Milestone 6: Site Execution Supervision & Foundation Invoicing',
        billingAmount: 14200000,
        collectionAmount: 13500000,
        status: 'Partially Paid',
        issueDate: getMonthDate(0, 5),
        dueDate: getMonthDate(0, 20),
        paymentDate: getMonthDate(0, 18),
        notes: 'Current month site milestone inspection and certified contractor progress billing.'
      }
    ];

    for (const inv of seedInvoices) {
      await this.invoiceRepo.create(inv);
    }
    console.log('[Seed] Live Billing & Invoicing records seeded successfully.');
  }
}
