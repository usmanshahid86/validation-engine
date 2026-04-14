import type { PrismaClient, runtime_mode_record } from '@prisma/client';
export type RuntimeMode = 'simulation' | 'paper_execution' | 'shadow' | 'live_safe_mode' | 'live_normal_mode' | 'live_degraded_mode' | 'paused';

/**
 * Standalone helper — read the current runtime mode from DB.
 * Falls back to 'shadow' if no record exists (safe default).
 * Handlers call this on each job to honour kill-switch and pause/resume.
 * No caching — PostgreSQL round-trip is cheap with an existing connection.
 */
export async function getCurrentMode(db: PrismaClient): Promise<RuntimeMode> {
  const record = await db.runtime_mode_record.findFirst({
    orderBy: { changed_at: 'desc' },
    select: { mode: true },
  });
  return (record?.mode as RuntimeMode | undefined) ?? 'shadow';
}
import { buildAuditCreate } from '@tve/audit';

export class RuntimeModeRepository {
  constructor(private readonly db: PrismaClient) {}

  async getCurrent(): Promise<runtime_mode_record | null> {
    return this.db.runtime_mode_record.findFirst({
      orderBy: { changed_at: 'desc' },
    });
  }

  async transitionMode(input: {
    mode: RuntimeMode;
    changedBy: string;
    reason?: string;
  }): Promise<runtime_mode_record> {
    return this.db.$transaction(async (tx) => {
      const record = await tx.runtime_mode_record.create({
        data: {
          mode: input.mode,
          changed_by: input.changedBy,
          reason: input.reason,
        },
      });

      await tx.audit_log.create({
        data: buildAuditCreate({
          action: 'mode.changed',
          entityType: 'runtime_mode_record',
          entityId: record.id,
          actor: input.changedBy,
          after: { mode: input.mode, reason: input.reason },
        }),
      });

      return record;
    });
  }

  async getHistory(limit = 50): Promise<runtime_mode_record[]> {
    return this.db.runtime_mode_record.findMany({
      orderBy: { changed_at: 'desc' },
      take: limit,
    });
  }
}
