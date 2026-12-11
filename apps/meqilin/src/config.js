import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  port: Number(process.env.PORT || 4100),
  databaseUrl: process.env.DATABASE_URL || '',            // 空 = 用本地 PGlite
  databaseSsl: process.env.DATABASE_SSL === '1',
  // Vercel 上只有 /tmp 能写（而且不长久）：数据库用 DATABASE_URL，文件用 R2（src/storage.js），这里只放临时的发件箱等
  dataDir: process.env.DATA_DIR || (process.env.VERCEL ? '/tmp/meqilin-data' : path.join(root, 'data')),
  // 域名 → 门户。员工都从内部门户域名（ivf.meiqilin.com）进，/ivf 是客户、/donor 是捐献者（侧栏切换）。
  // donor.meiqilin.com 是招募网站（apps/recruit），不要填进 DONOR_HOSTS；只有另给捐献者门户单独一个域名时才设。
  hosts: {
    donor: (process.env.DONOR_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean),
  },
  sessionDays: 7,
  // 给诊所发邮件：SMTP_URL 形如 smtps://user:pass@smtp.example.com:465。不配就进本地发件箱（data/outbox/*.eml），不真发。
  mail: {
    smtpUrl: process.env.SMTP_URL || '',
    from: process.env.MAIL_FROM || 'MeQilin Care Team <care@meiqilin.com>',
    // 回信地址：care+<token>@meiqilin.com。对方回信由邮件服务商（Mailgun / SendGrid / Postmark 的 inbound）转发到 /api/inbound/email
    replyLocal: process.env.MAIL_REPLY_LOCAL || 'care',
    replyDomain: process.env.MAIL_REPLY_DOMAIN || 'meiqilin.com',
    inboundKey: process.env.INBOUND_KEY || '',
  },
  // AI 解析用药说明：有 ANTHROPIC_API_KEY 就用 Claude，没有就用内置规则（只认常见英文格式）
  // 企业微信（可选）：配了才由系统自动发打针提醒，否则工作台列出来由客服手动发
  wechat: {
    corpId: process.env.WECOM_CORP_ID || '',
    secret: process.env.WECOM_SECRET || '',
    sender: process.env.WECOM_SENDER || '',   // 发送人：企业微信里的员工 userid
  },
  ai: {
    enabled: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) && process.env.MQ_AI !== 'off',
    model: process.env.MQ_AI_MODEL || 'claude-opus-5-5',
  },
  // 地址验证：配了 Google 的 key 就调 Address Validation API（美国、墨西哥、加拿大等），否则只做格式校验
  address: { googleKey: process.env.GOOGLE_MAPS_API_KEY || '' },
  // Zoom 视频通话（可选）：配了 Server-to-Server OAuth 应用，系统直接开 Zoom 会议（自动云录像），
  // 录像和文字记录好了以后 Zoom 回调 /api/zoom/webhook，系统自动把讲话文字、聊天存进沟通记录。不配就手动贴会议链接、上传文字记录
  zoom: {
    accountId: process.env.ZOOM_ACCOUNT_ID || '',
    clientId: process.env.ZOOM_CLIENT_ID || '',
    clientSecret: process.env.ZOOM_CLIENT_SECRET || '',
    webhookSecret: process.env.ZOOM_WEBHOOK_SECRET || '',
    user: process.env.ZOOM_USER || 'me',      // 用哪个 Zoom 账号开会（邮箱或 userId）
    // 录像存进我们自己的存储、大小核对无误后，把 Zoom 云端那份移到回收站（30 天内可在 Zoom 恢复）。设 0 保留
    trashAfterSave: process.env.ZOOM_TRASH_AFTER_SAVE !== '0',
    get enabled() { return Boolean(this.accountId && this.clientId && this.clientSecret); },
  },
  // 客户门户邀请链接的域名（发给客户的链接）。不设就用请求的域名
  // 招募网站（捐献者招募网站）把申请推过来时带的共享密钥（HMAC 签名用）
  recruit: { secret: process.env.RECRUIT_SYNC_SECRET || '', url: process.env.RECRUIT_SITE_URL || '' },
  portalBase: process.env.PORTAL_BASE_URL || '',
  // 客户网站上能约的顾问时间：按顾问所在时区，每天几点到几点、星期几、每段多长、往后看几天。访客选好的时段别人就看不到了
  consult: {
    tz: process.env.CONSULT_TZ || 'Asia/Shanghai',
    hours: process.env.CONSULT_HOURS || '7-23',        // 北京时间 7 点到 23 点（最后一段 22:30 开始），美国客户也能约到傍晚和早上
    weekdays: process.env.CONSULT_WEEKDAYS || '1-6',   // 1=周一 … 7=周日
    step: Number(process.env.CONSULT_SLOT_MIN || 30),
    days: Number(process.env.CONSULT_DAYS || 14),
    leadHours: Number(process.env.CONSULT_LEAD_HOURS || 12), // 至少提前几小时
    notify: (process.env.CONSULT_NOTIFY || '').split(',').map((s) => s.trim()).filter(Boolean), // 有新咨询时发邮件提醒这些员工邮箱
  },
  staffBase: process.env.STAFF_BASE_URL || '', // 发给员工的邀请 / 重设密码链接用这个域名
  publicDir: path.join(root, 'public'),
};
