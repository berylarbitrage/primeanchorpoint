// 打包"在线演示版"：从本地数据库导出快照（表 + 照片），配上 demo/api.js（浏览器内模拟后端），输出到 demo-dist/。
// 用法：npm run seed && node scripts/build-demo.mjs   （不用开服务器；服务器开着也行，PGlite 只读一下）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.DATA_DIR ||= path.join(root, 'data');
const { many, close } = await import('../src/db/index.js');
const { config } = await import('../src/config.js');
const out = path.join(root, 'demo-dist');

const data = { exported_at: new Date().toISOString(), tables: {}, blobs: {} };
for (const t of ['users', 'referrers', 'applications', 'full_applications', 'messages', 'files', 'notes', 'audit_log', 'emails', 'contacts']) {
  data.tables[t] = await many(`SELECT * FROM ${t} ORDER BY 1`);
}
for (const u of data.tables.users) { u.has_password = Boolean(u.password_hash); delete u.password_hash; delete u.setup_token; }
// 照片：小图直接放进快照（演示数据里的都是几 KB 的 PNG）；大文件不放
for (const f of data.tables.files) {
  const p = path.join(config.dataDir, 'files', f.storage_key);
  if (fs.existsSync(p) && f.size_bytes < 300_000) data.blobs[f.id] = fs.readFileSync(p).toString('base64');
  delete f.storage_key;
}
await close();

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true });
fs.copyFileSync(path.join(root, 'demo/api.js'), path.join(out, 'js/api.js'));
fs.writeFileSync(path.join(out, 'data.json'), JSON.stringify(data));
let html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
html = html
  .replace('<title>MeQilin · Egg &amp; Sperm Donor Program</title>', `<title>美麒麟捐献者招募 · 在线演示</title>
<meta name="claude:search" content="MeQilin (美麒麟) egg and sperm donor recruiting site prototype for donor.meiqilin.com: public website with a 3-step pre-screen wizard, admin and applicant sign-in pages (password or one-time email link, single sign-on with the MeQilin internal portal), applicant portal with a full application that autosaves, and a Chinese recruiting admin with stages, decisions, messages, notes, team roles and referrals; two-way sync with the MeQilin internal portal. Deep green and champagne gold.">
<script>window.RECRUIT_DEMO = { fileUrl: () => '' };</script>`)
  .replace('href="/css/app.css"', 'href="css/app.css"')
  .replace('src="/js/app.js"', 'src="js/app.js"')
  .replace('<div id="root"></div>', '<div id="root"><div style="padding:60px;text-align:center;color:#999;font-family:sans-serif">MeQilin · loading demo…</div></div>');
fs.writeFileSync(path.join(out, 'index.html'), html);
console.log(`demo-dist ready · data.json ${(fs.statSync(path.join(out, 'data.json')).size / 1024).toFixed(0)} KB`);
