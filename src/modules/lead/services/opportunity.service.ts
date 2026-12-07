import { OpportunityRepository } from '../repositories/opportunity.repository';
import { OpportunityModel } from '../models/opportunity.model';
import { getDataSource } from '../../../shared/config/data-source';
import { LeadModel } from '../models/lead.model';
import { ClientModel } from '../../client/models/client.model';
import { ClientRepository } from '../../client/repositories/client.repository';

export class OpportunityService {
  private oppRepo: OpportunityRepository;

  constructor() {
    this.oppRepo = new OpportunityRepository();
  }

  async syncLiveOpportunities(companyId?: string, branchId?: string | null): Promise<void> {
    try {
      const ds = await getDataSource();
      const leadRepo = ds.getRepository(LeadModel);
      const oppModelRepo = ds.getRepository(OpportunityModel);

      // 1. Purge standalone deals or legacy deals that have no real lead
      await oppModelRepo
        .createQueryBuilder()
        .delete()
        .from(OpportunityModel)
        .where('leadId IS NULL OR leadId = :emptyLeadId', { emptyLeadId: '' })
        .execute();

      // 2. Fetch all real live leads in the database
      const leads = await leadRepo.find({ order: { id: 'ASC' } });

      for (const lead of leads) {
        const matchConditions: Array<Record<string, any>> = [{ leadId: String(lead.id) }];
        if (lead.leadId) {
          matchConditions.push({ leadId: lead.leadId });
        }

        // Fetch all matching opportunities for this lead and deduplicate extras
        const matches = await oppModelRepo.find({
          where: matchConditions,
          order: { createdAt: 'ASC' }
        });
        let existing = matches[0] || null;
        if (matches.length > 1) {
          const extras = matches.slice(1);
          await oppModelRepo.remove(extras);
        }

        // Determine live stage from lead status
        const statusLower = (lead.status || '').toLowerCase();
        let stage = 'Discovery';
        if (statusLower.includes('won') || statusLower.includes('converted')) {
          stage = 'Won';
        } else if (statusLower.includes('negotiat')) {
          stage = 'Negotiation';
        } else if (statusLower.includes('proposal')) {
          stage = 'Proposal Sent';
        } else if (statusLower.includes('lost') || statusLower.includes('reject')) {
          stage = 'Lost';
        } else {
          stage = 'Discovery';
        }

        const budgetNum = parseFloat(String(lead.estimatedBudget || 0).replace(/[^0-9.]/g, '')) || 0;
        const cleanLeadId = lead.leadId || `LD-${lead.id}`;
        const dealCode = cleanLeadId.replace(/^(LEAD|LD)-/i, 'OPP-');

        if (!existing) {
          // Check collision on dealId to satisfy unique constraint
          let finalDealCode = dealCode;
          const collision = await oppModelRepo.findOne({ where: { dealId: finalDealCode } });
          if (collision) {
            finalDealCode = `${dealCode}-${lead.id}`;
          }

          // Create live opportunity linked to lead
          const newDeal = oppModelRepo.create({
            dealId: finalDealCode,
            name: lead.leadTitle || lead.projectName || `Project Opportunity #${lead.id}`,
            clientName: (lead.clientName || lead.contactPerson || lead.company || 'Direct Client').trim(),
            company: lead.company || lead.organisation || lead.contactPerson || lead.clientName || 'Direct Client',
            leadId: cleanLeadId,
            clientId: lead.clientId || null,
            companyId: lead.companyId || companyId || 'COM-001',
            branchId: lead.branchId || branchId || null,
            dealValue: budgetNum,
            stage: stage,
            probability: this.getDefaultProbabilityForStage(stage),
            expectedClosureDate: lead.expectedCompletionDate || '2027-12-31',
            assignedEmployee: lead.assignedEmployee || 'Unassigned',
            notes: `Live lead opportunity synchronized from ${cleanLeadId}`
          });
          const savedNew = await oppModelRepo.save(newDeal);
          if (stage === 'Won') {
            await this.ensureClientForLeadOrOpp(lead, savedNew);
          }
        } else {
          // Keep live attributes in sync (name, client, budget, lead code)
          existing.name = lead.leadTitle || lead.projectName || existing.name;
          existing.company = lead.company || lead.organisation || existing.company;
          existing.clientName = (lead.clientName || lead.contactPerson || lead.company || existing.clientName || 'Direct Client').trim();
          existing.leadId = cleanLeadId;
          if (lead.leadId) {
            existing.leadId = lead.leadId;
          }
          if (lead.estimatedBudget !== undefined && lead.estimatedBudget !== null && String(lead.estimatedBudget).trim() !== '') {
            existing.dealValue = budgetNum;
          } else if ((!existing.dealValue || Number(existing.dealValue) === 0) && budgetNum > 0) {
            existing.dealValue = budgetNum;
          }
          if ((!existing.assignedEmployee || existing.assignedEmployee === 'Unassigned') && lead.assignedEmployee) {
            existing.assignedEmployee = lead.assignedEmployee;
          }
          if (!existing.expectedClosureDate && lead.expectedCompletionDate) {
            existing.expectedClosureDate = lead.expectedCompletionDate;
          }
          if (existing.stage === 'Won') {
            existing.probability = 100;
            // Live deal was marked Won: preserve Won stage and sync Won status to lead
            if (!lead.status || !lead.status.toLowerCase().includes('won')) {
              lead.status = 'Won';
              await leadRepo.save(lead);
            }
          } else if (stage === 'Won') {
            existing.stage = 'Won';
            existing.probability = 100;
          } else if (stage === 'Lost') {
            existing.stage = 'Lost';
            existing.probability = 0;
          } else if (existing.stage !== stage) {
            existing.stage = stage;
            existing.probability = this.getDefaultProbabilityForStage(stage);
          } else if (existing.probability === undefined || existing.probability === null) {
            existing.probability = this.getDefaultProbabilityForStage(existing.stage);
          }
          if (lead.clientId && (!existing.clientId || existing.clientId !== lead.clientId)) {
            existing.clientId = lead.clientId;
          }
          const savedExisting = await oppModelRepo.save(existing);
          if (stage === 'Won' || existing.stage === 'Won') {
            await this.ensureClientForLeadOrOpp(lead, savedExisting);
          }
        }
      }
    } catch (err) {
      console.warn('[OpportunityService] syncLiveOpportunities warning:', err);
    }
  }

  async syncSingleLead(lead: LeadModel): Promise<OpportunityModel | null> {
    try {
      const ds = await getDataSource();
      const oppModelRepo = ds.getRepository(OpportunityModel);

      const statusLower = (lead.status || '').toLowerCase();
      let stage = 'Discovery';
      if (statusLower.includes('won') || statusLower.includes('converted')) {
        stage = 'Won';
      } else if (statusLower.includes('negotiat')) {
        stage = 'Negotiation';
      } else if (statusLower.includes('proposal')) {
        stage = 'Proposal Sent';
      } else if (statusLower.includes('lost') || statusLower.includes('reject')) {
        stage = 'Lost';
      } else {
        stage = 'Discovery';
      }

      const budgetNum = parseFloat(String(lead.estimatedBudget || 0).replace(/[^0-9.]/g, '')) || 0;
      const cleanLeadId = lead.leadId || `LD-${lead.id}`;
      const dealCode = cleanLeadId.replace(/^(LEAD|LD)-/i, 'OPP-');

      let existing = await oppModelRepo.findOne({
        where: [
          { leadId: String(lead.id) },
          { leadId: cleanLeadId },
          { dealId: dealCode }
        ]
      });

      if (!existing) {
        let finalDealCode = dealCode;
        const collision = await oppModelRepo.findOne({ where: { dealId: finalDealCode } });
        if (collision) {
          finalDealCode = `${dealCode}-${lead.id}`;
        }

        const newDeal = oppModelRepo.create({
          dealId: finalDealCode,
          name: lead.leadTitle || lead.projectName || `Project Opportunity #${lead.id}`,
          clientName: (lead.clientName || lead.contactPerson || lead.company || 'Direct Client').trim(),
          company: lead.company || lead.organisation || lead.contactPerson || lead.clientName || 'Direct Client',
          leadId: cleanLeadId,
          clientId: lead.clientId || null,
          companyId: lead.companyId || 'COM-001',
          branchId: lead.branchId || null,
          dealValue: budgetNum,
          stage: stage,
          probability: this.getDefaultProbabilityForStage(stage),
          expectedClosureDate: lead.expectedCompletionDate || '2027-12-31',
          assignedEmployee: lead.assignedEmployee || 'Unassigned',
          notes: `Live lead opportunity synchronized from ${cleanLeadId}`
        });
        const savedNew = await oppModelRepo.save(newDeal);
        if (stage === 'Won') {
          await this.ensureClientForLeadOrOpp(lead, savedNew);
        }
        return savedNew;
      } else {
        existing.name = lead.leadTitle || lead.projectName || existing.name;
        existing.company = lead.company || lead.organisation || existing.company;
        existing.clientName = (lead.clientName || lead.contactPerson || lead.company || existing.clientName || 'Direct Client').trim();
        existing.leadId = cleanLeadId;
        if (budgetNum > 0) {
          existing.dealValue = budgetNum;
        }
        if (lead.assignedEmployee) {
          existing.assignedEmployee = lead.assignedEmployee;
        }
        if (lead.clientId) {
          existing.clientId = lead.clientId;
        }
        existing.stage = stage;
        existing.probability = this.getDefaultProbabilityForStage(stage);
        const savedExisting = await oppModelRepo.save(existing);
        if (stage === 'Won' || existing.stage === 'Won') {
          await this.ensureClientForLeadOrOpp(lead, savedExisting);
        }
        return savedExisting;
      }
    } catch (err) {
      console.warn('[OpportunityService] syncSingleLead warning:', err);
      return null;
    }
  }

  async getAll(companyId?: string, branchId?: string | null): Promise<OpportunityModel[]> {
    await this.syncLiveOpportunities(companyId, branchId);
    return await this.oppRepo.findAll(companyId, branchId);
  }

  async getById(id: string): Promise<OpportunityModel | null> {
    return await this.oppRepo.findById(id);
  }

  async create(data: Partial<OpportunityModel>): Promise<OpportunityModel> {
    if (!data.dealId) {
      const count = await this.oppRepo.count(data.companyId);
      const year = new Date().getFullYear();
      data.dealId = `OPP-${year}-${String(count + 1).padStart(3, '0')}`;
    }

    if (data.probability === undefined || data.probability === null) {
      data.probability = this.getDefaultProbabilityForStage(data.stage || 'Proposal Sent');
    }

    const created = await this.oppRepo.create(data);
    if (created.leadId && created.clientId) {
      try {
        const ds = await getDataSource();
        const leadRepo = ds.getRepository(LeadModel);
        const lead = !isNaN(Number(created.leadId))
          ? await leadRepo.findOne({ where: { id: Number(created.leadId) } })
          : await leadRepo.findOne({ where: { leadId: created.leadId } });
        if (lead && (!lead.clientId || lead.clientId !== created.clientId)) {
          lead.clientId = created.clientId;
          await leadRepo.save(lead);
        }
      } catch (err) {
        console.warn('[OpportunityService] create lead sync note:', err);
      }
    }
    return created;
  }

  public async ensureClientForLeadOrOpp(
    lead: LeadModel | null,
    opp: OpportunityModel,
    userContext?: { companyId?: string; branchId?: string | null; role?: string },
    throwOnError: boolean = false
  ): Promise<ClientModel | null> {
    try {
      const ds = await getDataSource();
      const clientRepo = ds.getRepository(ClientModel);
      const leadRepo = ds.getRepository(LeadModel);
      const clientRepoObj = new ClientRepository();

      const targetCompanyId = (lead?.companyId || opp.companyId || userContext?.companyId || 'COM-001').trim();
      const targetBranchId =
        lead?.branchId !== undefined
          ? lead.branchId
          : opp.branchId !== undefined
            ? opp.branchId
            : (userContext?.branchId ?? null);

      const isUUID = (str?: string | null) =>
        Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim()));

      const matchesCompany = (c: ClientModel | null): c is ClientModel => {
        if (!c) return false;
        if (!targetCompanyId || targetCompanyId === 'COM-001') return true;
        return !c.companyId || c.companyId === targetCompanyId || c.companyId === 'COM-001';
      };

      let client: ClientModel | null = null;

      // 1. Check opp.clientId (scoped to target company)
      if (opp.clientId) {
        const candidate = isUUID(opp.clientId)
          ? await clientRepo.findOne({ where: { id: opp.clientId } })
          : await clientRepo.findOne({ where: { clientCode: opp.clientId } });
        if (matchesCompany(candidate)) client = candidate;
      }

      // 2. Check lead.clientId (scoped to target company)
      if (!client && lead?.clientId) {
        const candidate = isUUID(lead.clientId)
          ? await clientRepo.findOne({ where: { id: lead.clientId } })
          : await clientRepo.findOne({ where: { clientCode: lead.clientId } });
        if (matchesCompany(candidate)) client = candidate;
      }

      // 3. Check by lead mobile (strictly scoped to targetCompanyId so other companies' clients never collide)
      if (!client && lead?.mobile && lead.mobile.trim()) {
        const cleanMobile = lead.mobile.trim().replace(/\D/g, '').slice(-10);
        if (cleanMobile.length >= 10) {
          client = await clientRepoObj.findByMobile(cleanMobile, targetCompanyId);
        }
      }

      // 4. Check by lead email (strictly scoped to targetCompanyId)
      if (!client && lead?.email && lead.email.trim() && !lead.email.includes('@client.com')) {
        client = await clientRepoObj.findByEmail(lead.email.trim(), targetCompanyId);
      }

      // 5. If no client exists in this company, create a new one (with retry on concurrent clientCode collision)
      if (!client) {
        const rawName = (lead?.clientName || lead?.contactPerson || opp.clientName || '').trim();
        const rawComp = (lead?.company || lead?.organisation || opp.company || '').trim();
        const dealTitle = (lead?.leadTitle || lead?.projectName || opp.name || 'Client Project').trim();

        const clientName = rawName || rawComp || dealTitle || 'Client Account';
        const company = rawComp || rawName || clientName;
        const contactPerson = rawName || clientName;
        const rawDigits = (lead?.mobile || '').replace(/\D/g, '');
        const mobile = rawDigits.length >= 10 ? rawDigits.slice(-10) : '9999999999';
        const address = (lead?.siteAddress || lead?.locationAddress || 'Main Office / Site').trim();
        const city = (lead?.city || 'Chennai').trim();
        const state = (lead?.state || 'Tamil Nadu').trim();
        const country = (lead?.country || 'India').trim();
        const clientType = lead?.projectType || 'Corporate';

        let lastSaveErr: any = null;
        for (let attempt = 0; attempt < 5; attempt++) {
          const clientCode = await clientRepoObj.getNextClientCode();
          const email = (lead?.email && lead.email.trim() && !lead.email.includes('@client.com')
            ? lead.email.trim()
            : `${clientCode.toLowerCase().replace(/[^a-z0-9]/g, '')}@client.com`);

          const draftClient = clientRepo.create({
            clientCode,
            companyId: targetCompanyId,
            branchId: targetBranchId,
            clientName,
            company,
            contactPerson,
            mobile,
            email,
            address,
            city,
            state,
            country,
            clientType,
            status: 'Active',
            remarks: `Created automatically upon winning Opportunity ${opp.dealId || opp.name || clientName}`
          });

          try {
            client = await clientRepo.save(draftClient);
            break;
          } catch (saveErr: any) {
            lastSaveErr = saveErr;
            const errText = String(saveErr?.message || saveErr?.detail || '').toLowerCase();
            if (errText.includes('unique') || errText.includes('duplicate') || saveErr?.code === '23505') {
              continue;
            }
            throw saveErr;
          }
        }
        if (!client && lastSaveErr) {
          throw lastSaveErr;
        }
      }

      // 6. Ensure relations are linked
      if (client) {
        if (!opp.clientId || opp.clientId !== client.id) {
          opp.clientId = client.id;
          await this.oppRepo.save(opp);
        }
        if (lead && (!lead.clientId || lead.clientId !== client.id || (lead.status || '').toLowerCase() !== 'won')) {
          lead.clientId = client.id;
          lead.status = 'Won';
          await leadRepo.save(lead);
        }
      }

      return client;
    } catch (err) {
      console.error('[OpportunityService] ensureClientForLeadOrOpp error:', err);
      if (throwOnError) throw err;
      return null;
    }
  }

  async update(id: string, data: Partial<OpportunityModel>, userContext?: any): Promise<OpportunityModel | null> {
    let existing = await this.oppRepo.findById(id);
    if (!existing) {
      try {
        const ds = await getDataSource();
        const leadRepo = ds.getRepository(LeadModel);
        const cleanId = id.replace(/^(OPP|LD|LEAD)-/i, '').trim();
        const lead = !isNaN(Number(cleanId))
          ? await leadRepo.findOne({ where: [{ id: Number(cleanId) }, { leadId: id }, { leadId: cleanId }, { leadId: `LEAD-${cleanId}` }] })
          : await leadRepo.findOne({ where: [{ leadId: id }, { leadId: cleanId }] });
        if (lead) {
          existing = await this.syncSingleLead(lead);
        }
      } catch (findLeadErr) {
        console.warn('[OpportunityService] update findLead fallback error:', findLeadErr);
      }
    }
    if (!existing) return null;

    if (data.stage && data.stage !== existing.stage) {
      return await this.updateStage(id, data.stage, data.probability, userContext);
    }

    Object.assign(existing, data);
    const saved = await this.oppRepo.save(existing);
    if (saved.stage === 'Won') {
      await this.ensureClientForLeadOrOpp(null, saved, userContext);
    }
    return saved;
  }

  async updateStage(
    id: string,
    stage: string,
    explicitProbability?: number,
    userContext?: { companyId?: string; branchId?: string | null; role?: string }
  ): Promise<OpportunityModel | null> {
    let existing = await this.oppRepo.findById(id);
    if (!existing) {
      try {
        const ds = await getDataSource();
        const leadRepo = ds.getRepository(LeadModel);
        const cleanId = id.replace(/^(OPP|LD|LEAD)-/i, '').trim();
        const lead = !isNaN(Number(cleanId))
          ? await leadRepo.findOne({ where: [{ id: Number(cleanId) }, { leadId: id }, { leadId: cleanId }, { leadId: `LEAD-${cleanId}` }] })
          : await leadRepo.findOne({ where: [{ leadId: id }, { leadId: cleanId }] });
        if (lead) {
          existing = await this.syncSingleLead(lead);
        }
      } catch (findLeadErr) {
        console.warn('[OpportunityService] updateStage findLead fallback error:', findLeadErr);
      }
    }

    if (!existing) return null;

    const isWon = String(stage || '').trim().toLowerCase() === 'won';
    const normalizedStage = isWon ? 'Won' : stage;

    existing.stage = normalizedStage;
    if (explicitProbability !== undefined && explicitProbability !== null) {
      existing.probability = explicitProbability;
    } else {
      existing.probability = this.getDefaultProbabilityForStage(normalizedStage);
    }

    const saved = await this.oppRepo.save(existing);

    // Sync with linked Lead and auto-create Client on Won
    let matchedLead: LeadModel | null = null;
    if (existing.leadId) {
      try {
        const ds = await getDataSource();
        const leadRepo = ds.getRepository(LeadModel);
        const cleanLeadId = existing.leadId.replace(/^(LD|LEAD)-/i, '').trim();
        matchedLead = !isNaN(Number(cleanLeadId))
          ? await leadRepo.findOne({ where: [{ id: Number(cleanLeadId) }, { leadId: existing.leadId }, { leadId: cleanLeadId }] })
          : await leadRepo.findOne({ where: [{ leadId: existing.leadId }, { leadId: cleanLeadId }] });

        if (matchedLead) {
          if (isWon) {
            matchedLead.status = 'Won';
          } else if (normalizedStage === 'Lost') {
            matchedLead.status = 'Lost';
          } else if (normalizedStage === 'Negotiation') {
            matchedLead.status = 'Negotiation';
          } else if (normalizedStage === 'Proposal Sent') {
            matchedLead.status = 'Proposal Sent';
          } else if (normalizedStage === 'Discovery') {
            if (!['new lead', 'contacted', 'requirement collection'].includes((matchedLead.status || '').toLowerCase())) {
              matchedLead.status = 'Contacted';
            }
          }
          await leadRepo.save(matchedLead);
        }
      } catch (err) {
        console.warn('[OpportunityService] Lead sync note:', err);
      }
    }

    if (isWon) {
      await this.ensureClientForLeadOrOpp(matchedLead, saved, userContext, true);
    }

    return saved;
  }

  async delete(id: string): Promise<boolean> {
    return await this.oppRepo.delete(id);
  }

  public getDefaultProbabilityForStage(stage: string): number {
    const s = stage.toLowerCase();
    if (s.includes('won')) return 100;
    if (s.includes('lost')) return 0;
    if (s.includes('negotiat')) return 85;
    if (s.includes('proposal')) return 60;
    if (s.includes('discovery') || s.includes('qualif') || s.includes('present')) return 30;
    return 50;
  }

  async ensureSeeded(): Promise<void> {
    await this.syncLiveOpportunities();
  }
}
