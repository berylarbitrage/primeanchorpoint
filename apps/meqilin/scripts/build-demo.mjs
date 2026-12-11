// 打包"在线演示版"：从正在运行的系统导出数据快照，配上 demo/api.js（浏览器内模拟后端），输出到 demo-dist/。
// 用法：npm run seed && npm start   （另开一个终端）  node scripts/build-demo.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEMPLATES } from '../src/templates/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'demo-dist');
const base = process.env.DEMO_SOURCE || 'http://localhost:4100';

const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'meqilin2026' }) });
if (!login.ok) throw new Error(`登录失败：${login.status}（先 npm run seed && npm start）`);
const cookie = login.headers.get('set-cookie').split(';')[0];
const get = async (url, portal = 'ivf') => {
  const r = await fetch(`${base}/api${url}`, { headers: { cookie, 'X-Portal': portal } });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
};

const data = {};
data['/me'] = await get('/me');
data['/dashboard@ivf'] = await get('/dashboard', 'ivf');
data['/dashboard@donor'] = await get('/dashboard', 'donor');
// 用管理员导出（能看到全部字段）；在线版按当前登录账号的权限再遮挡联系方式和捐献者身份
for (const u of ['/inquiries', '/cases', '/orgs', '/donors', '/funnel', '/admin-board', '/documents/unfiled', '/clients', '/users', '/staff-log']) data[u] = await get(u);
data['/catalog'] = await get('/catalog?kind=all'); // 捐卵者和捐精者都要：演示里按 ?kind= 再分
const now = Date.now();
data['/calendar'] = await get(`/calendar?from=${new Date(now - 35 * 864e5).toISOString()}&to=${new Date(now + 56 * 864e5).toISOString()}`);
for (const c of data['/cases']) data[`/cases/${c.id}`] = await get(`/cases/${c.id}`);
const cycleIds = new Set();
for (const d of data['/donors']) {
  const x = await get(`/donors/${d.id}`, 'donor');
  data[`/donors/${d.id}`] = x;
  x.cycles.forEach((y) => cycleIds.add(y.id));
}
for (const id of cycleIds) data[`/cycles/${id}`] = await get(`/cycles/${id}`, 'donor');
// 诊所邮件、打针日历：按客户 / 捐献者 / 周期导出，在线版合并成一份在内存里改
const mail = new Map();
const doses = new Map();
const parses = new Map();
data.mailctx = {};
const owners = [...data['/cases'].map((c) => ['case_id', c.id, 'ivf']), ...data['/donors'].map((d) => ['donor_id', d.id, 'donor']), ...[...cycleIds].map((id) => ['donor_cycle_id', id, 'donor'])];
for (const [k, id, portal] of owners) {
  const qs = `${k}=${id}`;
  const ctx = await get(`/clinic-mail/context?${qs}`, portal);
  data.mailctx[qs] = { ref: ctx.ref, patient: ctx.patient, docs: ctx.docs };  // people / patients 在线版按当前家庭成员现算
  for (const m of await get(`/clinic-messages?${qs}`, portal)) { delete m.parse; mail.set(m.id, m); }
  const md = await get(`/med-doses?${qs}`, portal);
  for (const x of md.doses) doses.set(x.id, x);
  for (const p of md.parses) parses.set(p.id, { ...p, case_id: null, donor_id: null, donor_cycle_id: null, ...(await get(`/instructions/${p.id}`, portal)) });
}
data.mail = [...mail.values()];
data.doses = [...doses.values()].sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
data.parses = [...parses.values()].sort((a, b) => b.id - a.id);
// 在线版新建案例 / 周期时按同样的模板生成步骤
data.templates = TEMPLATES;

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true });
fs.copyFileSync(path.join(root, 'demo/api.js'), path.join(out, 'js/api.js'));
fs.writeFileSync(path.join(out, 'data.json'), JSON.stringify(data));

let html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
html = html
  .replace('<title>美麒麟 · 内部门户</title>', `<title>美麒麟内部门户 · 在线演示</title>
<meta name="claude:search" content="美麒麟内部门户的可操作原型，首页是给客户看的网站（服务介绍，中英西三语，填信息约会议），员工在"咨询"里转成客户、排会议：ivf 客户档案门户和 donor 捐献者门户。可以看工作台、案例看板、全部客户、对接诊所、员工与权限、案例流程、捐献者库、捐卵周期和日历，上传文件、勾完成步骤，管理员给客服勾选权限；给对接诊所发邮件要进展和文件，诊所来件归档到对应步骤，用药说明解析成打针日历；一个家庭里每人一份资料，检查和知情同意书分开；打针前给客户发微信提醒。深墨绿配香槟金的后台管理界面，类似 CRM 和案例管理系统。">
<script>window.MQ_DEMO = true;</script>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@500;600;700&family=Noto+Sans+SC:wght@300;400;500;700&display=swap">`)
  .replace('href="/css/app.css"', 'href="css/app.css"')
  .replace('src="/js/app.js"', 'src="js/app.js"')
  .replace('<div id="root"></div>', '<div id="root"><div style="padding:60px;text-align:center;color:#999;font-family:sans-serif">美麒麟内部门户 · 正在加载演示数据…</div></div>');
fs.writeFileSync(path.join(out, 'index.html'), html);
const size = fs.statSync(path.join(out, 'data.json')).size;
console.log(`demo-dist ready · data.json ${(size / 1024).toFixed(0)} KB · ${Object.keys(data).length} responses`);
