// 美麒麟招募网站：捐卵 / 捐精招募网站 + 申请人门户 + 招募后台，和美麒麟内部门户双向同步。
// 本地：http://localhost:4300（网站）· /admin（团队后台）· /portal（申请人）
import express from 'express';
import path from 'node:path';
import { config } from './src/config.js';
import { migrate, one } from './src/db/index.js';
import { loadUser } from './src/auth.js';
import { router as authRoutes } from './src/routes/auth.js';
import { router as publicRoutes } from './src/routes/public.js';
import { router as portalRoutes } from './src/routes/portal.js';
import { router as adminRoutes } from './src/routes/admin.js';
import { router as integrationRoutes } from './src/routes/integrations.js';
import { router as signinRoutes, pages as signinPages } from './src/routes/signin.js';
import { flushSync } from './src/domain/sync.js';
import { runReminders } from './src/domain/reminders.js';
import { mailMode } from './src/domain/mail.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use('/api/integrations', express.json({ limit: '2mb', verify: (req, _res, buf) => { req.rawBody = buf; } })); // 美麒麟推送要原始 body 验签
  app.use(express.json({ limit: '1mb' }));
  app.use(loadUser);
  app.use('/api', integrationRoutes, signinRoutes, authRoutes, publicRoutes, portalRoutes, adminRoutes);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  app.use(signinPages); // /auth/confirm（邮件里的登录链接）、/auth/meqilin（从美麒麟直接登录）

  // 前端：一个单页（网站 / 门户 / 后台）
  app.use(express.static(config.publicDir, { index: false }));
  app.get(['/', '/*rest'], (_req, res) => res.sendFile(path.join(config.publicDir, 'index.html')));

  app.use((err, _req, res, _next) => {
    let status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 400 : 500);
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') status = 400;
    if (status >= 500) console.error(err);
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'A file is too large.' : err.code?.startsWith?.('LIMIT_') ? 'Too many files.' : err.message;
    res.status(status).json({ error: status >= 500 ? 'Something went wrong. Please try again.' : msg, detail: err.detail });
  });
  return app;
}

export async function start(port = config.port) {
  await migrate();
  if (!(await one('SELECT 1 FROM users LIMIT 1'))) await (await import('./src/db/seed.js')).seed();
  const server = createApp().listen(port, () => console.log(`美麒麟招募网站 on http://localhost:${server.address().port}  ·  /admin  ·  /portal  ·  邮件：${mailMode() === 'smtp' ? 'SMTP' : '本地发件箱 data/outbox'}  ·  美麒麟同步：${config.meqilin.enabled ? config.meqilin.url : '未配置'}`));
  const base = config.siteUrl || `http://localhost:${port}`;
  setInterval(() => flushSync().catch((e) => console.warn('[meqilin]', e.message)), 60_000).unref();
  setInterval(() => runReminders(base).catch((e) => console.warn('[reminders]', e.message)), 60 * 60_000).unref();
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) await start();
