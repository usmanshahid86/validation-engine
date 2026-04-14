import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';

interface Opts { db: PrismaClient }

export const performanceRoutes: FastifyPluginAsync<Opts> = async (app, opts) => {
  app.get('/summary', { preHandler: [app.authenticate] }, async () => {
    const totalPositions = await opts.db.position_instance.count();
    const closedPositions = await opts.db.position_instance.count({
      where: { status: { in: ['closed', 'reconciled', 'attributed', 'reported'] } },
    });
    return { totalPositions, closedPositions };
  });

  app.get('/pnl', { preHandler: [app.authenticate] }, async () => {
    return opts.db.pnl_ledger_entry.findMany({
      orderBy: { accrued_at: 'desc' },
      take: 100,
    });
  });

  app.get('/funding', { preHandler: [app.authenticate] }, async () => {
    return opts.db.pnl_ledger_entry.findMany({
      where: { entry_type: 'funding' },
      orderBy: { accrued_at: 'desc' },
      take: 100,
    });
  });

  app.get('/twilight-utility', { preHandler: [app.authenticate] }, async () => {
    return opts.db.twilight_utility_assessment.findMany({
      orderBy: { assessed_at: 'desc' },
      take: 50,
    });
  });
};
