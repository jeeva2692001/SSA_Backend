import { getDataSource } from '../../../shared/config/data-source';
import { InvoiceModel } from '../models/invoice.model';
import { PaymentTransactionModel } from '../models/payment-transaction.model';
import { Repository } from 'typeorm';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InvoiceRepository {
  private async getRepo(): Promise<Repository<InvoiceModel>> {
    const ds = await getDataSource();
    return ds.getRepository(InvoiceModel);
  }

  private async getTxRepo(): Promise<Repository<PaymentTransactionModel>> {
    const ds = await getDataSource();
    return ds.getRepository(PaymentTransactionModel);
  }

  async findAll(companyId?: string, branchId?: string | null): Promise<InvoiceModel[]> {
    const repo = await this.getRepo();
    const where: any = {};
    if (companyId) where.companyId = companyId;
    if (branchId) where.branchId = branchId;
    return await repo.find({ where, order: { issueDate: 'DESC', createdAt: 'DESC' } });
  }

  async findById(id: string): Promise<InvoiceModel | null> {
    const repo = await this.getRepo();
    const cleanId = (id || '').trim();
    if (!cleanId) return null;
    if (UUID_REGEX.test(cleanId)) {
      const byUuid = await repo.findOne({ where: { id: cleanId } });
      if (byUuid) return byUuid;
    }
    return await repo.findOne({ where: { invoiceNumber: cleanId } });
  }

  async findByInvoiceNumber(invoiceNumber: string): Promise<InvoiceModel | null> {
    const repo = await this.getRepo();
    return await repo.findOne({ where: { invoiceNumber } });
  }

  async create(data: Partial<InvoiceModel>): Promise<InvoiceModel> {
    const repo = await this.getRepo();
    const entity = repo.create(data);
    return await repo.save(entity);
  }

  async save(entity: InvoiceModel): Promise<InvoiceModel> {
    const repo = await this.getRepo();
    return await repo.save(entity);
  }

  async delete(id: string): Promise<boolean> {
    const repo = await this.getRepo();
    const txRepo = await this.getTxRepo();
    await txRepo.delete({ invoiceId: id });
    const res = await repo.delete(id);
    return (res.affected ?? 0) > 0;
  }

  async count(companyId?: string): Promise<number> {
    const repo = await this.getRepo();
    const where: any = {};
    if (companyId) where.companyId = companyId;
    return await repo.count({ where });
  }

  async findTransactionsByInvoiceId(invoiceId: string): Promise<PaymentTransactionModel[]> {
    const repo = await this.getTxRepo();
    return await repo.find({ where: { invoiceId }, order: { paymentDate: 'DESC', createdAt: 'DESC' } });
  }

  async findAllTransactions(companyId?: string, branchId?: string | null): Promise<PaymentTransactionModel[]> {
    const repo = await this.getTxRepo();
    const where: any = {};
    if (companyId) where.companyId = companyId;
    if (branchId) where.branchId = branchId;
    return await repo.find({ where, order: { paymentDate: 'DESC', createdAt: 'DESC' } });
  }

  async createTransaction(data: Partial<PaymentTransactionModel>): Promise<PaymentTransactionModel> {
    const repo = await this.getTxRepo();
    const entity = repo.create(data);
    return await repo.save(entity);
  }

  async findTransactionById(txId: string): Promise<PaymentTransactionModel | null> {
    const repo = await this.getTxRepo();
    if (!UUID_REGEX.test((txId || '').trim())) return null;
    return await repo.findOne({ where: { id: txId } });
  }
}
