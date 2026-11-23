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
    userContext?: { companyId?: string; branchId?: string | null; role?: string }
  ): Promise<ClientModel | null> {
    try {
      const ds = await getDataSource();
      const clientRepo = ds.getRepository(ClientModel);
      const leadRepo = ds.getRepository(LeadModel);
      const clientRepoObj = new ClientRepository();

      const isUUID = (str?: string | null) =>
        Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim()));

      let client: ClientModel | null = null;

      // 1. Check opp.clientId
      if (opp.clientId) {
        client = isUUID(opp.clientId)
          ? await clientRepo.findOne({ where: { id: opp.clientId } })
          : await clientRepo.findOne({ where: { clientCode: opp.clientId } });
      }

      // 2. Check lead.clientId
      if (!client && lead?.clientId) {
        client = isUUID(lead.clientId)
          ? await clientRepo.findOne({ where: { id: lead.clientId } })
          : await clientRepo.findOne({ where: { clientCode: lead.clientId } });
      }

      // 3. Check by lead mobile
      if (!client && lead?.mobile && lead.mobile.trim()) {
        const cleanMobile = lead.mobile.trim().replace(/\D/g, '').slice(-10);
        if (cleanMobile.length >= 10) {
          client = await clientRepo.findOne({ where: { mobile: cleanMobile } });
        }
      }

      // 4. Check by lead email
      if (!client && lead?.email && lead.email.trim() && !lead.email.includes('@client.com')) {
        client = await clientRepo.findOne({ where: { email: lead.email.trim() } });
      }

      // 5. If no client exists, create a new one
      if (!client) {
        const clientCode = await clientRepoObj.getNextClientCode();
        const rawName = (lead?.clientName || lead?.contactPerson || opp.clientName || '').trim();
        const rawComp = (lead?.company || lead?.organisation || opp.company || '').trim();
        const dealTitle = (lead?.leadTitle || lead?.projectName || opp.name || 'Client Project').trim();

        const clientName = rawName || rawComp || dealTitle;
        const company = rawComp || rawName || clientName;
        const contactPerson = rawName || clientName;
        const mobile = (lead?.mobile || '9999999999').replace(/\D/g, '').slice(-10).padStart(10, '9');
        const email = (lead?.email && !lead.email.includes('@client.com')
          ? lead.email.trim()
          : `${clientCode.toLowerCase().replace(/[^a-z0-9]/g, '')}@client.com`);
        const address = (lead?.siteAddress || lead?.locationAddress || 'Main Office / Site').trim();
        const city = (lead?.city || 'Chennai').trim();
        const state = (lead?.state || 'Tamil Nadu').trim();
        const country = (lead?.country || 'India').trim();
        const clientType = lead?.projectType || 'Corporate';

        const companyId = userContext?.companyId || lead?.companyId || opp.companyId || 'COM-001';
        const branchId = userContext?.branchId !== undefined ? userContext.branchId : (lead?.branchId !== undefined ? lead.branchId : (opp.branchId || null));

        client = clientRepo.create({
          clientCode,
          companyId,
          branchId,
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

        client = await clientRepo.save(client);
      }

      // 6. Ensure relations are linked
      if (client) {
        if (!opp.clientId || opp.clientId !== client.id) {
          opp.clientId = client.id;
          await this.oppRepo.save(opp);
        }
        if (lead && (!lead.clientId || lead.clientId !== client.id)) {
          lead.clientId = client.id;
          lead.status = 'Won';
          await leadRepo.save(lead);
        }
      }

      return client;
    } catch (err) {
      console.warn('[OpportunityService] ensureClientForLeadOrOpp error:', err);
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

    existing.stage = stage;
    if (explicitProbability !== undefined && explicitProbability !== null) {
      existing.probability = explicitProbability;
    } else {
      existing.probability = this.getDefaultProbabilityForStage(stage);
    }

    const saved = await this.oppRepo.save(existing);

    // Sync with linked Lead and auto-create Client on Won
    if (existing.leadId) {
      try {
        const ds = await getDataSource();
        const leadRepo = ds.getRepository(LeadModel);
        const cleanLeadId = existing.leadId.replace(/^(LD|LEAD)-/i, '').trim();
        const lead = !isNaN(Number(cleanLeadId))
          ? await leadRepo.findOne({ where: [{ id: Number(cleanLeadId) }, { leadId: existing.leadId }, { leadId: cleanLeadId }] })
          : await leadRepo.findOne({ where: [{ leadId: existing.leadId }, { leadId: cleanLeadId }] });

        if (lead) {
          if (stage === 'Won') {
            lead.status = 'Won';
          } else if (stage === 'Lost') {
            lead.status = 'Lost';
          } else if (stage === 'Negotiation') {
            lead.status = 'Negotiation';
          } else if (stage === 'Proposal Sent') {
            lead.status = 'Proposal Sent';
          } else if (stage === 'Discovery') {
            if (!['new lead', 'contacted', 'requirement collection'].includes((lead.status || '').toLowerCase())) {
              lead.status = 'Contacted';
            }
          }
          await leadRepo.save(lead);

          if (stage === 'Won') {
            await this.ensureClientForLeadOrOpp(lead, saved, userContext);
          }
        } else if (stage === 'Won') {
          await this.ensureClientForLeadOrOpp(null, saved, userContext);
        }
      } catch (err) {
        console.warn('[OpportunityService] Lead sync note:', err);
      }
    } else if (stage === 'Won') {
      await this.ensureClientForLeadOrOpp(null, saved, userContext);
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

  public async ensureClientForLeadOrOpp(lead: LeadModel, opp: OpportunityModel): Promise<void> {
    try {
      const clientRepo = new ClientRepository();
      const scopedCompanyId = lead.companyId || opp.companyId || 'COM-001';

      let client = null;
      if (opp.clientId) {
        client = await clientRepo.findById(opp.clientId);
      }
      if (!client && lead.clientId) {
        client = await clientRepo.findById(lead.clientId);
      }
      if (!client && lead.mobile && lead.mobile.trim()) {
        client = await clientRepo.findByMobile(lead.mobile.trim(), scopedCompanyId);
      }

      if (!client) {
        const clientCode = await clientRepo.getNextClientCode();
        const clientName = (opp.clientName || lead.clientName || lead.contactPerson || lead.company || 'Client Account').trim();
        const company = (opp.company || lead.company || lead.organisation || clientName).trim();
        const contactPerson = (lead.contactPerson || clientName).trim();
        const mobile = (lead.mobile || '9999999999').replace(/\D/g, '').slice(0, 10).padStart(10, '9');
        const email = (lead.email || `${clientCode.toLowerCase().replace(/[^a-z0-9]/g, '')}@client.com`).trim();

        client = await clientRepo.create({
          clientCode,
          companyId: scopedCompanyId,
          branchId: opp.branchId || lead.branchId || null,
          clientName,
          company,
          contactPerson,
          mobile,
          email,
          address: (lead.siteAddress || lead.locationAddress || 'Main Office / Site').trim(),
          city: (lead.city || 'Chennai').trim(),
          state: (lead.state || 'Tamil Nadu').trim(),
          country: (lead.country || 'India').trim(),
          clientType: lead.projectType || 'Corporate',
          status: 'Active',
          remarks: `Auto-created from Won Opportunity ${opp.dealId || opp.name}`
        });
      }

      if (client && client.id) {
        const ds = await getDataSource();
        if (!opp.clientId || opp.clientId !== client.id) {
          opp.clientId = client.id;
          await ds.getRepository(OpportunityModel).save(opp);
        }
        if (!lead.clientId || lead.clientId !== client.id) {
          lead.clientId = client.id;
          await ds.getRepository(LeadModel).save(lead);
        }
      }
    } catch (err) {
      console.warn('[OpportunityService] ensureClientForLeadOrOpp warning:', err);
    }
  }

  async ensureSeeded(): Promise<void> {
    await this.syncLiveOpportunities();
  }
}
