import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  port: Number(process.env.PORT || 4300),
  databaseUrl: process.env.DATABASE_URL || '',            // 空 = 用本地 PGlite
  databaseSsl: process.env.DATABASE_SSL === '1',
  // Vercel 上只有 /tmp 能写（而且不长久）：数据库用 DATABASE_URL，文件用 R2（src/storage.js），这里只放临时的发件箱等
  dataDir: process.env.DATA_DIR || (process.env.VERCEL ? '/tmp/recruit-data' : path.join(root, 'data')),
  siteUrl: process.env.SITE_URL || '',                    // 邮件里的链接用这个域名；不设就用请求的域名
  sessionDays: 14,
  // 发邮件：SMTP_URL 形如 smtps://user:pass@smtp.example.com:465。不配就进本地发件箱（data/outbox/*.eml），不真发
  mail: {
    smtpUrl: process.env.SMTP_URL || '',
    from: process.env.MAIL_FROM || 'MeQilin <hello@meqilin.example>',
  },
  // 和美麒麟内部门户双向同步：同一个共享密钥（美麒麟那边的 RECRUIT_SYNC_SECRET 环境变量）
  meqilin: {
    url: (process.env.MEQILIN_URL || '').replace(/\/$/, ''),   // 美麒麟内部门户的地址
    secret: process.env.MEQILIN_SYNC_SECRET || '',
    get enabled() { return Boolean(this.url && this.secret); },
  },
  publicDir: path.join(root, 'public'),
};
