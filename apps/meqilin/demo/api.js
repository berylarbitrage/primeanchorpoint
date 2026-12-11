// 在线演示版的 api.js：没有服务器，数据来自 data.json（从真实系统导出的快照），
// 写操作在浏览器内存里模拟同样的规则：缺文件不能完成、关卡没过不能完成、上传自动命名归档。
// 刷新页面恢复原样。由 scripts/build-demo.mjs 复制到 demo-dist/js/api.js。
import { portal } from './router.js';
import { toast } from './ui.js';
import { ALL_CATEGORIES } from './categories.js';

const DATA = await (await fetch('./data.json')).json();
const ME = DATA['/me'].user;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
const uploadedToday = [];
let nextId = 900000;

class DemoError extends Error {
  constructor(message, detail) { super(message); this.status = 409; this.detail = detail; }
}

// 所有详情页里的步骤，按 id 索引
const details = Object.entries(DATA).filter(([k]) => /^\/(cases|donors|cycles)\/\d+$/.test(k)).map(([, v]) => v);
const findStep = (id) => {
  for (const d of details) {
    const s = d.steps.find((x) => x.id === Number(id));
    if (s) return { s, d };
  }
  throw new DemoError('步骤不存在');
};
const codeOf = (d) => d.case?.code || d.donor?.code || d.cycle?.donor_code;
const dashboards = () => [DATA['/dashboard@ivf'], DATA['/dashboard@donor']];

function refreshSummary(d) {
  const next = d.steps.find((s) => s.status === 'todo');
  d.progress.done = d.steps.filter((s) => s.status !== 'todo').length;
  d.progress.next_step = next ? next.name : null;
  if (d.case) {
    const row = DATA['/cases'].find((r) => r.id === d.case.id);
    if (row) Object.assign(row, { status: d.case.status, done: d.progress.done, next_step: d.progress.next_step, current_stage: next?.stage || 'closing' });
  }
}

function dropFromDashboards(stepId) {
  for (const db of dashboards()) {
    for (const k of ['overdue', 'today']) db.todo[k] = db.todo[k].filter((t) => t.id !== stepId);
    db.uploads = db.uploads.filter((t) => t.id !== stepId);
  }
}

function upload(form) {
  const file = form.get('file');
  const stepId = form.get('step_id');
  const ext = (file.name.match(/\.[a-z0-9]+$/i) || ['.pdf'])[0].toLowerCase();
  if (!stepId) {
    const d = DATA[`/cases/${form.get('case_id')}`];
    const doc = { id: nextId++, category: 'unfiled', label: file.name, file_name: `${d.case.code}_待归档_${file.name.replace(/\s+/g, '').replace(/\.[^.]+$/, '')}_${today}${ext}`, uploaded_at: new Date().toISOString(), case_code: d.case.code };
    d.docs.unshift(doc);
    DATA['/documents/unfiled'].unshift(doc);
    uploadedToday.push(doc.file_name);
    return doc;
  }
  const { s, d } = findStep(stepId);
  const label = form.get('label');
  const req = s.required.find((r) => r.label === label);
  const doc = { id: nextId++, step_id: s.id, category: req?.cat || 'unfiled', label, sensitive: false, uploaded_at: new Date().toISOString(),
    file_name: `${codeOf(d)}_${ALL_CATEGORIES[req?.cat] || '待归档'}_${label.replace(/\s+/g, '')}_${today}${ext}`, step_name: s.name };
  s.docs.push(doc);
  s.missing = s.missing.filter((m) => m.label !== label);
  if (d.docs) d.docs.unshift(doc);
  for (const db of dashboards()) for (const t of [...db.todo.overdue, ...db.todo.today, ...db.uploads]) if (t.id === s.id) t.missing = s.missing.map((m) => m.label);
  uploadedToday.push(doc.file_name);
  return doc;
}

function complete(id, body) {
  const { s, d } = findStep(id);
  if (s.mirror) throw new DemoError('这是另一边的共享步骤，只读；由对方完成后自动同步');
  if (s.status !== 'todo') throw new DemoError('这一步已经处理过了');
  if (s.missing.length) throw new DemoError(`还缺 ${s.missing.length} 个必传文件：${s.missing.map((m) => m.label).join('、')}`, { missing: s.missing });
  if (s.gates.length) {
    if (!body.override) throw new DemoError('关卡未通过', { gates: s.gates });
    if (ME.role !== 'admin') throw new DemoError('只有管理员可以强制放行');
  }
  if (s.outcome === 'beta' && !['positive', 'negative'].includes(body.outcome)) throw new DemoError('请选择验孕结果：阳性或阴性');
  Object.assign(s, { status: 'done', done_at: new Date().toISOString(), done_by: ME.display_name });

  // 状态推进、关卡解除（和后端 workflow.js 同样的规则）
  if (s.sets?.case && d.case) d.case.status = s.sets.case;
  if (s.sets?.cycle && d.cycle) d.cycle.status = s.sets.cycle;
  if (s.sets?.donor && d.donor) d.donor.status = s.sets.donor;
  for (const g of [...(s.clears || []), ...(s.funds ? ['funded'] : [])]) for (const x of d.steps) x.gates = x.gates.filter((y) => y !== g);
  if (s.outcome === 'beta') {
    if (body.outcome === 'positive') d.case.status = 'Pregnant';
    else {
      const n = (s.attempt_no || 1) + 1;
      const loop = d.steps.filter((x) => ['transfer_schedule', 'transfer', 'beta'].includes(x.key) && (x.attempt_no || 1) === n - 1);
      const fresh = loop.map((x) => ({ ...x, id: nextId++, status: 'todo', attempt_no: n, docs: [], missing: x.required, done_at: null, done_by: null, due_at: null }));
      d.steps.splice(d.steps.indexOf(s) + 1, 0, ...fresh);
      for (const x of d.steps.slice(d.steps.indexOf(s) + fresh.length + 1)) if (x.status === 'todo') x.attempt_no = n;
      d.attempts?.push({ attempt_no: n - 1, beta_result: 'negative' });
    }
  }
  dropFromDashboards(s.id);
  refreshSummary(d);
  return s;
}

function filterList(rows, q, fields) {
  return rows.filter((r) => Object.entries(q).every(([k, v]) => {
    if (!v) return true;
    if (k === 'q') return fields.some((f) => JSON.stringify(f(r) ?? '').toLowerCase().includes(v.toLowerCase()));
    if (k === 'type') return r.case_type === v;
    if (k === 'listed') return String(r.listed) === String(v === '1');
    return String(r[k]) === v;
  }));
}

async function handle(method, url, body) {
  const [path, qs] = url.split('?');
  const q = Object.fromEntries(new URLSearchParams(qs || ''));
  if (method === 'GET') {
    if (path === '/dashboard') return DATA[`/dashboard@${portal()}`];
    if (path === '/cases') return filterList(DATA['/cases'], q, [(r) => r.code, (r) => r.client_name]);
    if (path === '/donors') return filterList(DATA['/donors'], q, [(r) => r.code, (r) => r.profile]);
    if (path === '/calendar') {
      const from = new Date(q.from), to = new Date(q.to);
      const inRange = (t) => new Date(t) >= from && new Date(t) < to;
      return { events: DATA['/calendar'].events.filter((e) => inRange(e.at)), due: DATA['/calendar'].due.filter((e) => inRange(e.due_at)) };
    }
    if (DATA[path]) return DATA[path];
    throw new DemoError('演示数据里没有这一页');
  }
  let m;
  if (path === '/logout') { toast('在线演示版不用登录'); return { ok: true }; }
  if (path === '/documents') return upload(body);
  if ((m = path.match(/^\/steps\/(\d+)\/complete$/))) return complete(m[1], body);
  if ((m = path.match(/^\/steps\/(\d+)\/na$/))) {
    if (!body.reason?.trim()) throw new DemoError('标"不适用"必须写原因');
    const { s, d } = findStep(m[1]);
    Object.assign(s, { status: 'na', na_reason: body.reason.trim(), done_at: new Date().toISOString() });
    dropFromDashboards(s.id); refreshSummary(d);
    return { ok: true };
  }
  if (path === '/communications') {
    const d = DATA[`/cases/${body.case_id}`];
    const step = body.step_id ? d.steps.find((s) => s.id === Number(body.step_id)) : null;
    d.comms.unshift({ ...body, id: nextId++, occurred_at: new Date().toISOString(), by_name: ME.display_name, step_name: step?.name });
    return { ok: true };
  }
  if ((m = path.match(/^\/payments\/(\d+)\/paid$/))) {
    for (const d of details) for (const p of d.payments || []) if (p.id === Number(m[1])) p.paid_on = today;
    for (const db of dashboards()) db.payments = db.payments.filter((p) => p.id !== Number(m[1]));
    return { ok: true };
  }
  if (path === '/closeout') {
    const db = DATA[`/dashboard@${portal()}`];
    const missing = [...DATA['/dashboard@ivf'].uploads].filter((u) => u.missing.length).map((u) => `${u.ref} ${u.name}：${u.missing.join('、')}`);
    const summary = { uploaded: uploadedToday, missing, tomorrow: DATA.tomorrow || [] };
    for (const x of dashboards()) x.closeout = { closed_at: new Date().toISOString() };
    void db;
    return summary;
  }
  throw new DemoError('在线演示版不能新建、换人或退出（数据是导出的快照）。完整功能请在本地运行：npm start');
}

async function request(method, url, body) {
  try {
    return structuredClone(await handle(method, url, body));
  } catch (e) {
    if (!(e instanceof DemoError)) console.error(e);
    throw e;
  }
}

export const api = {
  get: (u) => request('GET', u),
  post: (u, b = {}) => request('POST', u, b),
  upload: (u, form) => request('POST', u, form),
};

export function openDocument() {
  toast('在线演示版不含文件内容。正式系统点开即看原件，敏感文件每次查看都留痕');
}

// 角标：说明这是演示
const tag = document.createElement('div');
tag.textContent = '在线演示 · 数据为虚构 · 刷新恢复原样';
tag.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:40;background:#c49e64;color:#fff;font-size:12px;padding:5px 12px;border-radius:14px;box-shadow:0 4px 14px rgba(0,0,0,.15);pointer-events:none';
document.body.append(tag);
