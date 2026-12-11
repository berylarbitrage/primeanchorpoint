// 美麒麟内部门户：建 Express 应用（本地 server.js 和 Vercel api/index.js 共用）。
// 员工从 ivf.meiqilin.com 进，/ivf 是客户、/donor 是捐献者；donor.meiqilin.com 是招募网站（apps/recruit）。
import express from 'express';
import path from 'node:path';
import { config } from './src/config.js';
import { migrate } from './src/db/index.js';
import { bootstrap } from './src/bootstrap.js';
import { loadUser, detectPortal, requireUser } from './src/auth.js';
import { router as authRoutes } from './src/routes/auth.js';
import { router as caseRoutes } from './src/routes/cases.js';
import { router as donorRoutes } from './src/routes/donors.js';
import { router as dashRoutes } from './src/routes/dashboard.js';
import { router as clientRoutes } from './src/routes/clients.js';
import { router as orgRoutes } from './src/routes/orgs.js';
import { router as staffRoutes, inviteRouter as staffInviteRoutes } from './src/routes/staff.js';
import { router as mailRoutes, inboundRouter } from './src/routes/mail.js';
import { router as meetingRoutes, zoomWebhook } from './src/routes/meetings.js';
import { router as recruitRoutes } from './src/routes/recruit.js';
import { router as portalRoutes } from './src/routes/portal.js';
import { router as inquiryRoutes, publicRouter as inquiryPublic } from './src/routes/inquiries.js';
import { sendDueReminders, wechatMode } from './src/domain/wechat.js';
import { flushRecruitOutbox } from './src/domain/recruit-sync.js';


/** 定时任务：打针提醒（接了企业微信才真发）+ 推回招募网站失败的重试 */
export async function runJobs() {
  const out = {};
  out.wechat = await sendDueReminders().then(() => 'ok', (e) => (console.warn('[wechat]', e.message), e.message));
  out.recruit = await flushRecruitOutbox().then(() => 'ok', (e) => (console.warn('[recruit]', e.message), e.message));
  return out;
}

// Vercel Cron 按 vercel.json 的时间表 GET /api/cron/tick，带 Authorization: Bearer $CRON_SECRET
const cronRouter = express.Router();
cronRouter.get('/tick', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'unauthorized' });
  res.json(await runJobs());
});

let ready;
/** 建表 / 升级 + 第一次启动时放初始数据。多次调用只跑一次 */
export const init = () => (ready ||= migrate().then(bootstrap).catch((e) => { ready = null; throw e; }));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // 诊所回信的 webhook 带 base64 附件，单独放宽；其余接口 1mb
  app.use('/api/inbound', express.json({ limit: '40mb' }));
  app.use('/api/integrations', express.json({ limit: '5mb', verify: (req, _res, buf) => { req.rawBody = buf; } })); // 招募网站推送要原始 body 验签
  app.use('/api/zoom', express.json({ limit: '2mb', verify: (req, _res, buf) => { req.rawBody = buf; } })); // Zoom 回调要原始 body 验签
  app.use(express.json({ limit: '1mb' }));
  app.use(detectPortal, loadUser);

  app.use('/api/cron', cronRouter); // Vercel Cron（代替本地的 setInterval）
  // 客户门户：客户自己的会话，不经过员工登录
  app.use('/api/portal', portalRoutes);
  app.use('/api', authRoutes, inboundRouter, zoomWebhook, staffInviteRoutes, recruitRoutes, inquiryPublic);
  app.use('/api', requireUser, caseRoutes, donorRoutes, dashRoutes, clientRoutes, orgRoutes, staffRoutes, mailRoutes, meetingRoutes, inquiryRoutes);
  app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在' }));

  // 前端：同一个单页。/、/services、/profiles、/plan、/costs、/faq、/about、/consult 是给客户看的网站，/ivf、/donor 是员工系统，/portal 是客户 / 捐献者门户
  app.use(express.static(config.publicDir, { index: false }));
  app.get(['/', '/consult', '/consult/*rest', '/services', '/services/*rest', '/profiles', '/profiles/*rest', '/plan', '/costs', '/faq', '/about', '/ivf', '/ivf/*rest', '/donor', '/donor/*rest', '/portal', '/portal/*rest', '/join/*rest'], (_req, res) =>
    res.sendFile(path.join(config.publicDir, 'index.html')));

  // 统一错误：业务规则错误（如缺文件、关卡未过）返回 409 和中文提示
  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? '服务器出错了' : err.message, detail: err.detail });
  });
  return app;
}
