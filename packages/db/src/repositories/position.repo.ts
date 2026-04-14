import { type PrismaClient, type position_instance, Prisma } from '@prisma/client';
import type { PositionStatus, StrategyCategory, ExecutionTemplate } from '@tve/domain';
import { buildAuditCreate } from '@tve/audit';

export interface CreatePositionInput {
  executionPlanId: string;
  experimentCohortId?: string;
  category: StrategyCategory;
  template: ExecutionTemplate;
  totalNotionalUsd: Prisma.Decimal;
  zkosAccountIndex?: number;
}

export interface UpdatePositionStatusInput {
  id: string;
  status: PositionStatus;
  netDeltaUsd?: Prisma.Decimal;
  hedgeReadyAt?: Date;
  degradedAt?: Date;
  closedAt?: Date;
  emergencyExitReason?: string;
  actor: string;
}

export class PositionRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(input: CreatePositionInput): Promise<position_instance> {
    return this.db.$transaction(async (tx) => {
      const position = await tx.position_instance.create({
        data: {
          execution_plan_id: input.executionPlanId,
          experiment_cohort_id: input.experimentCohortId,
          category: input.category,
          template: input.template,
          total_notional_usd: input.totalNotionalUsd,
          net_delta_usd: new (input.totalNotionalUsd.constructor as typeof Prisma.Decimal)(0),
          zkos_account_index: input.zkosAccountIndex,
        },
      });

      await tx.audit_log.create({
        data: buildAuditCreate({
          action: 'position.opening',
          entityType: 'position_instance',
          entityId: position.id,
          actor: 'system',
          after: { status: position.status },
        }),
      });

      return position;
    });
  }

  async updateStatus(input: UpdatePositionStatusInput): Promise<position_instance> {
    return this.db.$transaction(async (tx) => {
      const before = await tx.position_instance.findUniqueOrThrow({
        where: { id: input.id },
        select: { status: true },
      });

      const updated = await tx.position_instance.update({
        where: { id: input.id },
        data: {
          status: input.status,
          net_delta_usd: input.netDeltaUsd,
          hedge_ready_at: input.hedgeReadyAt,
          degraded_at: input.degradedAt,
          closed_at: input.closedAt,
          emergency_exit_reason: input.emergencyExitReason,
        },
      });

      await tx.audit_log.create({
        data: buildAuditCreate({
          action: `position.${input.status}` as never,
          entityType: 'position_instance',
          entityId: input.id,
          actor: input.actor,
          before: { status: before.status },
          after: { status: input.status },
        }),
      });

      return updated;
    });
  }

  async findById(id: string): Promise<position_instance | null> {
    return this.db.position_instance.findUnique({ where: { id } });
  }

  async findActive(): Promise<position_instance[]> {
    return this.db.position_instance.findMany({
      where: {
        status: {
          in: ['opening', 'partially_hedged', 'hedged', 'active', 'degraded_hold', 'rebalance_pending'],
        },
      },
    });
  }

  async findByStatus(statuses: PositionStatus[]): Promise<position_instance[]> {
    return this.db.position_instance.findMany({
      where: { status: { in: statuses } },
      orderBy: { created_at: 'asc' },
    });
  }
}
