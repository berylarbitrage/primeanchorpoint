// 美麒麟内部门户：本地 / 自己的服务器跑这个（Vercel 跑 api/index.js）。
// 本地：http://localhost:4100/ivf  和  http://localhost:4100/donor
import { config } from './src/config.js';
import { createApp, init, runJobs } from './app.js';
import { wechatMode } from './src/domain/wechat.js';

await init();
createApp().listen(config.port, () => console.log(`MeQilin portal on http://localhost:${config.port}/ivf  ·  /donor  ·  微信提醒：${wechatMode() === 'wecom' ? '企业微信自动发' : '工作台手动发'}`));
// 打针提醒、推回招募网站的重试：每分钟一次（Vercel 上由 Vercel Cron 调 /api/cron/tick）
setInterval(() => runJobs(), 60_000).unref();
