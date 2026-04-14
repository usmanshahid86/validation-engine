import type { FastifyPluginAsync } from 'fastify';
import { loadEnv } from '@tve/config';

interface LoginBody {
  password: string;
}

interface ChangePasswordBody {
  currentPassword: string;
  newPassword: string;
}

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post<{ Body: LoginBody }>('/login', async (req, reply) => {
    const env = loadEnv();
    const { password } = req.body;

    if (password !== env.ADMIN_PASSWORD) {
      return reply.code(401).send({ statusCode: 401, error: 'Unauthorized', message: 'Invalid password' });
    }

    const token = await reply.jwtSign(
      { sub: 'admin', role: 'admin' },
      { expiresIn: env.SESSION_TTL_SECONDS },
    );

    reply
      .setCookie('token', token, {
        httpOnly: true,
        secure: process.env['NODE_ENV'] === 'production',
        sameSite: 'strict',
        maxAge: env.SESSION_TTL_SECONDS,
        path: '/',
      })
      .send({ token, expiresAt: new Date(Date.now() + env.SESSION_TTL_SECONDS * 1000) });
  });

  app.post('/logout', async (_req, reply) => {
    reply.clearCookie('token').send({ ok: true });
  });

  app.get('/session', { preHandler: [app.authenticate] }, async (req) => {
    const user = req.user as { sub: string; role: string; iat: number; exp: number };
    return {
      sub: user.sub,
      role: user.role,
      expiresAt: new Date(user.exp * 1000),
    };
  });

  app.post<{ Body: ChangePasswordBody }>('/change-password', { preHandler: [app.authenticate] }, async (req, reply) => {
    const env = loadEnv();
    const { currentPassword, newPassword } = req.body;

    if (currentPassword !== env.ADMIN_PASSWORD) {
      return reply.code(401).send({ error: 'Current password is incorrect' });
    }
    if (!newPassword || newPassword.length < 12) {
      return reply.code(400).send({ error: 'New password must be at least 12 characters' });
    }

    // In v1 the password lives in the environment — changing it requires an operator
    // to update the ADMIN_PASSWORD env var and restart. We surface this clearly.
    return reply.code(501).send({
      error: 'Password change requires updating ADMIN_PASSWORD env var and restarting the API',
      hint: 'Set ADMIN_PASSWORD=<new-value> in your .env and restart apps/api',
    });
  });
};
