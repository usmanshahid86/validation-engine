import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';

interface Opts { db: PrismaClient }

export const marketRoutes: FastifyPluginAsync<Opts> = async (app, opts) => {
  app.get('/snapshot', { preHandler: [app.authenticate] }, async () => {
    return opts.db.market_snapshot.findMany({
      orderBy: { captured_at: 'desc' },
      take: 10,
    });
  });

  app.get('/snapshots', { preHandler: [app.authenticate] }, async () => {
    return opts.db.market_snapshot.findMany({
      orderBy: { captured_at: 'desc' },
      take: 100,
    });
  });

  app.get('/balances', { preHandler: [app.authenticate] }, async () => {
    return opts.db.balance_snapshot.findMany({
      orderBy: { captured_at: 'desc' },
      take: 10,
    });
  });

  app.get('/funding-rates', { preHandler: [app.authenticate] }, async () => {
    return opts.db.market_snapshot.findMany({
      select: { venue: true, symbol: true, funding_rate: true, captured_at: true },
      orderBy: { captured_at: 'desc' },
      take: 20,
    });
  });
};
