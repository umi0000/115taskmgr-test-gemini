import { Hono } from 'hono';
import { attachContextMiddleware } from './middleware/auth';
import { authRoutes } from './routes/auth';
import { tasksRoutes } from './routes/tasks';
import { assignmentsRoutes } from './routes/assignments';
import { subsidiesRoutes } from './routes/subsidies';
import { usersRoutes } from './routes/users';
import { settingsRoutes } from './routes/settings';
import type { HonoEnv } from './types';

export const app = new Hono<HonoEnv>();

app.use('/api/*', attachContextMiddleware);

app.get('/api/health', (c) => c.json({ ok: true, timestamp: Date.now() }));

app.route('/api/auth', authRoutes);
app.route('/api/tasks', tasksRoutes);
app.route('/api/assignments', assignmentsRoutes);
app.route('/api/subsidies', subsidiesRoutes);
app.route('/api/users', usersRoutes);
app.route('/api/settings', settingsRoutes);

app.notFound(async (c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: `API 路由不存在: ${c.req.method} ${c.req.path}` }, 404);
  }
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Studio Task Panel Worker is running.', 200);
});

app.onError((err, c) => {
  console.error('[Worker Error]', err);
  return c.json(
    {
      error: err.message || '服务器内部错误',
    },
    500
  );
});

export default app;
