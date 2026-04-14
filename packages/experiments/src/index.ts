import type { PrismaClient } from '@prisma/client';
import { getLogger } from '@tve/logger';

const log = getLogger('experiments');

export interface CohortAssignmentResult {
  opportunityInstanceId: string;
  cohortId: string | null;
  cohortName: string | null;
  assigned: boolean;
}

/**
 * Assigns an opportunity instance to the first active experiment cohort.
 *
 * Assignment is deterministic and idempotent:
 * - If the opportunity already has a cohort, returns the existing assignment.
 * - If no active cohort exists (started and not ended), returns unassigned.
 * - Otherwise assigns to the first active cohort (by started_at desc — newest first).
 */
export async function assignCohort(
  db: PrismaClient,
  opportunityInstanceId: string,
): Promise<CohortAssignmentResult> {
  const opp = await db.opportunity_instance.findUnique({
    where: { id: opportunityInstanceId },
    select: { id: true, experiment_cohort_id: true },
  });

  if (!opp) {
    return { opportunityInstanceId, cohortId: null, cohortName: null, assigned: false };
  }

  // Idempotency: already assigned
  if (opp.experiment_cohort_id) {
    const cohort = await db.experiment_cohort.findUnique({
      where: { id: opp.experiment_cohort_id },
      select: { id: true, name: true },
    });
    return {
      opportunityInstanceId,
      cohortId: cohort?.id ?? opp.experiment_cohort_id,
      cohortName: cohort?.name ?? null,
      assigned: true,
    };
  }

  // Find the newest active cohort (started, not ended)
  const activeCohort = await db.experiment_cohort.findFirst({
    where: {
      started_at: { lte: new Date() },
      ended_at: null,
    },
    orderBy: { started_at: 'desc' },
  });

  if (!activeCohort) {
    return { opportunityInstanceId, cohortId: null, cohortName: null, assigned: false };
  }

  await db.opportunity_instance.update({
    where: { id: opportunityInstanceId },
    data: { experiment_cohort_id: activeCohort.id },
  });

  log.debug({ opportunityInstanceId, cohortId: activeCohort.id, cohortName: activeCohort.name }, 'Assigned to cohort');

  return {
    opportunityInstanceId,
    cohortId: activeCohort.id,
    cohortName: activeCohort.name,
    assigned: true,
  };
}
