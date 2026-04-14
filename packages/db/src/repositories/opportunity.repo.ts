import type { PrismaClient, opportunity_instance, Prisma } from '@prisma/client';
import type { OpportunityStatus } from '@tve/domain';
import { buildAuditCreate } from '@tve/audit';

export interface CreateOpportunityInput {
  strategyFamilyId: string;
  rawApiPayload: Prisma.InputJsonValue;
  signalCapturedAt: Date;
  experimentCohortId?: string;
}

export interface UpdateOpportunityStatusInput {
  id: string;
  status: OpportunityStatus;
  normalizedData?: Prisma.InputJsonValue;
  materializedAt?: Date;
  staleAt?: Date;
  supersededById?: string;
  actor: string;
}

export class OpportunityRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(input: CreateOpportunityInput): Promise<opportunity_instance> {
    return this.db.$transaction(async (tx) => {
      const opp = await tx.opportunity_instance.create({
        data: {
          strategy_family_id: input.strategyFamilyId,
          raw_api_payload: input.rawApiPayload,
          signal_captured_at: input.signalCapturedAt,
          experiment_cohort_id: input.experimentCohortId,
        },
      });

      await tx.audit_log.create({
        data: buildAuditCreate({
          action: 'opportunity.detected',
          entityType: 'opportunity_instance',
          entityId: opp.id,
          actor: 'system',
          after: { status: opp.status },
        }),
      });

      return opp;
    });
  }

  async updateStatus(input: UpdateOpportunityStatusInput): Promise<opportunity_instance> {
    return this.db.$transaction(async (tx) => {
      const before = await tx.opportunity_instance.findUniqueOrThrow({
        where: { id: input.id },
        select: { status: true },
      });

      const updated = await tx.opportunity_instance.update({
        where: { id: input.id },
        data: {
          status: input.status,
          normalized_data: input.normalizedData,
          materialized_at: input.materializedAt,
          stale_at: input.staleAt,
          superseded_by_id: input.supersededById,
        },
      });

      await tx.audit_log.create({
        data: buildAuditCreate({
          action: `opportunity.${input.status}` as never,
          entityType: 'opportunity_instance',
          entityId: input.id,
          actor: input.actor,
          before: { status: before.status },
          after: { status: input.status },
        }),
      });

      return updated;
    });
  }

  async findById(id: string): Promise<opportunity_instance | null> {
    return this.db.opportunity_instance.findUnique({ where: { id } });
  }

  async findByStrategyFamily(
    strategyFamilyId: string,
    statuses?: OpportunityStatus[],
  ): Promise<opportunity_instance[]> {
    return this.db.opportunity_instance.findMany({
      where: {
        strategy_family_id: strategyFamilyId,
        ...(statuses ? { status: { in: statuses } } : {}),
      },
      orderBy: { signal_captured_at: 'desc' },
    });
  }

  async findActive(): Promise<opportunity_instance[]> {
    return this.db.opportunity_instance.findMany({
      where: {
        status: {
          notIn: ['archived', 'stale', 'superseded', 'policy_rejected'],
        },
      },
      orderBy: { signal_captured_at: 'desc' },
    });
  }

  async findStale(olderThanMs: number): Promise<opportunity_instance[]> {
    const cutoff = new Date(Date.now() - olderThanMs);
    return this.db.opportunity_instance.findMany({
      where: {
        status: {
          in: ['detected', 'normalized', 'materialized', 'scored', 'policy_approved', 'allocated', 'planned'],
        },
        signal_captured_at: { lt: cutoff },
      },
    });
  }
}
