// 美麒麟内部门户入口。员工从 ivf.meiqilin.com 进，/ivf 是客户、/donor 是捐献者；donor.meiqilin.com 是招募网站（apps/recruit）。
// 本地：http://localhost:4100/ivf  和  http://localhost:4100/donor
import express from 'express';
import path from 'node:path';
import { config } from './src/config.js';
import { migrate, one } from './src/db/index.js';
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
import { seed } from './src/db/seed.js';
import { sendDueReminders, wechatMode } from './src/domain/wechat.js';
import { flushRecruitOutbox } from './src/domain/recruit-sync.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
// 诊所回信的 webhook 带 base64 附件，单独放宽；其余接口 1mb
app.use('/api/inbound', express.json({ limit: '40mb' }));
app.use('/api/integrations', express.json({ limit: '5mb', verify: (req, _res, buf) => { req.rawBody = buf; } })); // 招募网站推送要原始 body 验签
app.use('/api/zoom', express.json({ limit: '2mb', verify: (req, _res, buf) => { req.rawBody = buf; } })); // Zoom 回调要原始 body 验签
app.use(express.json({ limit: '1mb' }));
app.use(detectPortal, loadUser);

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

await migrate();
if (!(await one('SELECT 1 FROM users LIMIT 1'))) await seed();
app.listen(config.port, () => console.log(`MeQilin portal on http://localhost:${config.port}/ivf  ·  /donor  ·  微信提醒：${wechatMode() === 'wecom' ? '企业微信自动发' : '工作台手动发'}`));
// 打针提醒：每分钟看一次有没有到点要发的（只有接了企业微信才自动发）
setInterval(() => sendDueReminders().catch((e) => console.warn('[wechat]', e.message)), 60_000).unref();
// 推回招募网站的状态：失败的定时重试
setInterval(() => flushRecruitOutbox().catch((e) => console.warn('[recruit]', e.message)), 60_000).unref();
