// 在线演示版的 api.js：没有服务器，数据来自 data.json（从真实系统导出的快照 + 流程模板），
// 写操作在浏览器内存里按和后端 src/domain/workflow.js 同样的规则模拟：
// 缺文件不能完成、关卡没过不能完成、上传自动命名归档、按模板新建案例、选捐献者自动新建周期并两边联动。
// 刷新页面恢复原样。由 scripts/build-demo.mjs 复制到 demo-dist/js/api.js。
import { portal } from './router.js';
import { toast } from './ui.js';
import { ALL_CATEGORIES, PERMISSION_KEYS } from './categories.js';
import { normalizeOrg } from './validate.js';
import { looksLikeInstruction } from './mail-templates.js';
import { parseInstructionRules } from './med-rules.js';
import { simulatedReply } from './demo-replies.js';

const DATA = await (await fetch('./data.json')).json();
// 演示账号：admin / cs / cs2，密码都是 meqilin2026。权限在"员工与权限"页由管理员勾选，和正式系统一样生效。
const withPerms = (u) => ({ ...u, perms: u.role === 'admin' ? [...PERMISSION_KEYS] : (u.permissions || []).filter((k) => PERMISSION_KEYS.includes(k)) });
let ME = withPerms(DATA['/users'].find((u) => u.username === 'admin'));
const can = (k) => Boolean(ME?.perms.includes(k));
const need = (k) => { if (!can(k)) throw new DemoError('没有这项权限，请找管理员开通', { perm: k }, 403); };
const TEMPLATES = Object.fromEntries(DATA.templates.map((t) => [t.key, t]));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
const nowIso = () => new Date().toISOString();
const uploadedToday = [];
let nextId = 900000;

class DemoError extends Error {
  constructor(message, detail, status = 409) { super(message); this.status = status; this.detail = detail; }
}

// ───────── 索引与小工具 ─────────
const allDetails = () => Object.entries(DATA).filter(([k]) => /^\/(cases|donors|cycles)\/\d+$/.test(k)).map(([, v]) => v);
const findStep = (id) => {
  for (const d of allDetails()) {
    const s = d.steps.find((x) => x.id === Number(id));
    if (s) return { s, d };
  }
  throw new DemoError('步骤不存在');
};
const codeOf = (d) => d.case?.code || d.donor?.code || d.cycle?.donor_code;
const dashboards = () => [DATA['/dashboard@ivf'], DATA['/dashboard@donor']];
const maxNum = (codes) => Math.max(0, ...codes.map((c) => Number(String(c).replace(/\D/g, '')) || 0));
const pad = (n, w) => String(n).padStart(w, '0');
const nextKey = (prefix) => maxNum(Object.keys(DATA).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length))) + 1;
const applies = (def, settings) => !def.when || Object.entries(def.when).every(([k, v]) => settings?.[k] === v);
const FUNNEL_AFTER = { prescreen: 'application', application: 'interview', interview: 'aspirant', benefits: 'candidate' };

/** 和后端 workflow.stepPeople 一样：who=F/M 给对应的人，each 每人一份；单人家庭都给这一个人 */
function stepPeople(def, people) {
  if (!def.who || !people.length) return [null];
  if (def.who === 'each') return people;
  if (people.length === 1) return people;
  return [people.find((x) => x.sex === def.who) || null];
}
/** 按模板生成步骤（和后端 instantiate 一样：条件不满足的步骤不生成；检查、知情同意书按家庭成员分开） */
function buildSteps(templateKey, settings, people = []) {
  const t = TEMPLATES[templateKey];
  return t.definition.steps.map((def, i) => ({ def, seq: i + 1 })).filter(({ def }) => applies(def, settings))
    .flatMap(({ def, seq }) => stepPeople(def, people).map((person) => ({ def, seq, person }))).map(({ def, seq, person }) => ({
    id: nextId++, key: def.key, seq, stage: def.stage, name: person && people.length > 1 ? `${def.name}（${person.name_zh}）` : def.name, person_id: person?.id || null, status: 'todo', role: def.role,
    required: def.docs || [], docs: [], missing: def.docs || [], gates: [...(def.gate || [])],
    outcome: def.outcome || null, attempt_no: null, due_at: null, done_at: null, done_by: null, na_reason: null,
    gate_override: null, note: null, shared: def.shared || null, sets: def.sets || null, clears: def.clears || null,
    funds: Boolean(def.funds), list: Boolean(def.list), mirror_of: null, mirror: null,
  }));
}
const progressOf = (steps) => {
  const next = steps.find((s) => s.status === 'todo');
  return { total: steps.length, done: steps.filter((s) => s.status !== 'todo').length, missing_docs: 0, next_step: next ? next.name : null };
};

function pushUpdate(portalName, ref, detail, action = 'sync') {
  DATA[`/dashboard@${portalName}`].updates.unshift({ action, detail, ref, at: nowIso(), by_name: ME.display_name });
}

/** 详情变了以后，把列表、看板、漏斗、目录上的同一行也更新 */
function refreshSummary(d) {
  d.progress = { ...d.progress, ...progressOf(d.steps) };
  const next = d.steps.find((s) => s.status === 'todo');
  if (d.case) {
    const row = DATA['/cases'].find((r) => r.id === d.case.id);
    for (const cl of DATA['/clients']) for (const x of cl.cases) if (x.id === d.case.id) x.status = d.case.status;
    if (row) Object.assign(row, { status: d.case.status, done: d.progress.done, total: d.progress.total, next_step: d.progress.next_step, current_stage: next?.stage || 'closing' });
  }
  if (d.cycle) {
    for (const x of allDetails()) for (const y of x.cycles || []) if (y.id === d.cycle.id) Object.assign(y, { status: d.cycle.status, next_step: d.progress.next_step });
  }
  if (d.donor) {
    for (const list of [DATA['/donors'], DATA['/funnel']]) {
      const row = list.find((r) => r.id === d.donor.id);
      if (row) Object.assign(row, { status: d.donor.status, funnel_stage: d.donor.funnel_stage, listed: d.donor.listed, next_step: d.progress.next_step });
    }
    const inCatalog = DATA['/catalog'].some((r) => r.id === d.donor.id);
    if (d.donor.listed && d.donor.kind === 'egg' && d.donor.status === 'Candidate' && !inCatalog) {
      const { id, code, kind, profile, proven, cycles_done, region, fee_cents } = d.donor;
      DATA['/catalog'].push({ id, code, kind, profile, proven, cycles_done, region, fee_cents });
    }
    if (inCatalog && d.donor.status !== 'Candidate') DATA['/catalog'] = DATA['/catalog'].filter((r) => r.id !== d.donor.id);
  }
}

function dropFromDashboards(stepId) {
  for (const db of dashboards()) {
    for (const k of ['overdue', 'today']) db.todo[k] = db.todo[k].filter((t) => t.id !== stepId);
    db.uploads = db.uploads.filter((t) => t.id !== stepId);
  }
}

const donorDetailOf = (cycleDetail) => DATA[`/donors/${cycleDetail.cycle.donor_id}`];

/** 一步完成后的连锁：改状态、解除关卡、漏斗、上架、周期结清（和后端 applyStatusChanges 一样） */
function afterDone(s, d) {
  const sets = s.sets || {};
  if (sets.case && d.case) d.case.status = sets.case;
  if (sets.cycle && d.cycle) d.cycle.status = sets.cycle;
  const donorD = d.donor ? d : d.cycle ? donorDetailOf(d) : null;
  if (sets.donor && donorD) { donorD.donor.status = sets.donor; refreshSummary(donorD); }
  if (sets.cycle === 'Closed' && donorD) {
    Object.assign(donorD.donor, { status: 'Candidate', proven: true, cycles_done: donorD.donor.cycles_done + 1 });
    refreshSummary(donorD);
  }
  if (d.donor && FUNNEL_AFTER[s.key]) d.donor.funnel_stage = FUNNEL_AFTER[s.key];
  if (d.donor && s.list) d.donor.listed = true;
  for (const g of [...(s.clears || []), ...(s.funds ? ['funded'] : [])]) for (const x of d.steps) x.gates = x.gates.filter((y) => y !== g);
  // 关联了 IP 案例的周期：关键进展推到 ivf 工作台
  if (d.cycle?.case_code && (s.clears || s.sets) && !s.shared) pushUpdate('ivf', d.cycle.case_code, { step: `捐献者 ${d.cycle.donor_code}：${s.name}完成`, from: 'donor' });
  dropFromDashboards(s.id);
  refreshSummary(d);
  syncMirrors(s);
}

/** 主步骤完成 → 另一边的镜像步骤自动完成 */
function syncMirrors(master) {
  for (const d of allDetails()) {
    for (const m of d.steps.filter((x) => x.mirror_of === master.id && x.status === 'todo')) {
      Object.assign(m, { status: 'done', done_at: nowIso(), done_by: ME.display_name });
      pushUpdate(d.case ? 'ivf' : 'donor', d.case?.code || d.cycle?.code, { step: m.name, from: d.case ? 'donor' : 'ivf' });
      afterDone(m, d);
    }
  }
}

// ───────── 文件 ─────────
function upload(form) {
  const file = form.get('file');
  const stepId = form.get('step_id');
  const ext = (file.name.match(/\.[a-z0-9]+$/i) || ['.pdf'])[0].toLowerCase();
  if (!stepId) {
    const d = DATA[`/cases/${form.get('case_id')}`];
    const doc = { id: nextId++, category: 'unfiled', label: file.name, file_name: `${d.case.code}_待归档_${file.name.replace(/\s+/g, '').replace(/\.[^.]+$/, '')}_${today}${ext}`, uploaded_at: nowIso(), case_code: d.case.code };
    d.docs.unshift(doc);
    DATA['/documents/unfiled'].unshift(doc);
    uploadedToday.push(doc.file_name);
    return doc;
  }
  const { s, d } = findStep(stepId);
  if (s.mirror_of) throw new DemoError('共享步骤的文件请在另一边上传');
  const label = form.get('label');
  const req = s.required.find((r) => r.label === label);
  const doc = { id: nextId++, step_id: s.id, category: req?.cat || 'unfiled', label, sensitive: false, uploaded_at: nowIso(),
    file_name: `${codeOf(d)}_${ALL_CATEGORIES[req?.cat] || '待归档'}_${label.replace(/\s+/g, '')}_${today}${ext}`, step_name: s.name };
  s.docs.push(doc);
  s.missing = s.missing.filter((m) => m.label !== label);
  if (d.docs) d.docs.unshift(doc);
  for (const db of dashboards()) for (const t of [...db.todo.overdue, ...db.todo.today, ...db.uploads]) if (t.id === s.id) t.missing = s.missing.map((m) => m.label);
  uploadedToday.push(doc.file_name);
  pushUpdate(d.case ? 'ivf' : 'donor', codeOf(d), { file_name: doc.file_name }, 'upload');
  return doc;
}

// ───────── 步骤 ─────────
function complete(id, body) {
  const { s, d } = findStep(id);
  if (s.mirror_of) throw new DemoError('这是另一边的共享步骤，只读；由对方完成后自动同步');
  if (s.status !== 'todo') throw new DemoError('这一步已经处理过了');
  if (s.missing.length) throw new DemoError(`还缺 ${s.missing.length} 个必传文件：${s.missing.map((m) => m.label).join('、')}`, { missing: s.missing });
  if (s.gates.length) {
    if (!body.override) throw new DemoError('关卡未通过', { gates: s.gates });
    if (ME.role !== 'admin') throw new DemoError('只有管理员可以强制放行');
  }
  if (s.outcome === 'beta' && !['positive', 'negative'].includes(body.outcome)) throw new DemoError('请选择验孕结果：阳性或阴性');
  Object.assign(s, { status: 'done', done_at: nowIso(), done_by: ME.display_name });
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
  afterDone(s, d);
  return s;
}

// ───────── 新建案例（按模板生成步骤） ─────────
const CASE_TEMPLATE_NAME = { freeze: '冻卵', own_egg_surrogacy: '自卵 + 代孕', donor_egg_surrogacy: '捐卵 + 代孕' };
const SEXES = ['F', 'M', ''];
function cleanPerson(x, i) {
  const name = String(x.name_zh || '').trim();
  if (!name) throw new DemoError(`第 ${i + 1} 位成员的称呼没填`, null, 400);
  if (x.email && !/^\S+@\S+\.\S+$/.test(x.email)) throw new DemoError(`${name} 的邮箱格式不对`, null, 400);
  const lead = x.remind_lead_min == null || x.remind_lead_min === '' ? 60 : Number(x.remind_lead_min);
  if (!(Number.isInteger(lead) && lead >= 0 && lead <= 720)) throw new DemoError('提醒提前量要在 0–720 分钟之间', null, 400);
  const out = { name_zh: name, name_en: String(x.name_en || '').trim() || null, sex: SEXES.includes(x.sex) && x.sex ? x.sex : null,
    birth_date: x.birth_date || null, remind: Boolean(x.remind), remind_lead_min: lead, notes: String(x.notes || '').trim() || null };
  if (can('client.contact')) for (const k of CONTACT) if (k in x && x[k] !== '***') out[k] = String(x[k] || '').trim() || null;
  return out;
}
const guessSex = (n) => (/女士|小姐|太太/.test(n) ? 'F' : /先生/.test(n) ? 'M' : null);
function createCase(b) {
  if (!TEMPLATES[b.case_type]) throw new DemoError('请选案例类型');
  let client = b.client_id ? DATA['/clients'].find((r) => r.id === Number(b.client_id)) : null;
  if (b.client_id && !client) throw new DemoError('客户不存在', null, 404);
  if (!client) {
    const raw = b.people?.length ? b.people : String(b.name_zh || '').split(/\s*[&＆、]\s*/).filter(Boolean).map((n, i) => ({ name_zh: n, sex: guessSex(n), wechat: i ? '' : b.wechat, phone: i ? '' : b.phone, email: i ? '' : b.email }));
    if (!raw.length) throw new DemoError('至少填一位客户的称呼');
    const people = raw.map(cleanPerson).map((x, i) => ({ id: nextId++, sort: i + 1, wechat: null, phone: null, email: null, wecom_external_userid: null, ...x }));
    const code = `K${pad(maxNum(DATA['/clients'].map((r) => r.code)) + 1, 4)}`;
    client = { id: nextId++, code, name_zh: String(b.family_name || '').trim() || people.map((x) => x.name_zh).join(' & '), name_en: null, country: 'CN', language: 'zh',
      source: b.source || null, notes: null, created_at: nowIso(), owner: ME.display_name, last_contact: null, cases: [], people };
    DATA['/clients'].unshift(client);
  }
  const id = nextKey('/cases/');
  const code = `C${pad(maxNum(DATA['/cases'].map((r) => r.code)) + 1, 4)}`;
  const clinic = DATA['/orgs'].find((o) => o.id === Number(b.clinic_id));
  const t = TEMPLATES[b.case_type];
  const steps = buildSteps(b.case_type, b.settings, client.people);
  const c = {
    id, code, client_id: client.id, client_code: client.code, name_zh: client.name_zh, name_en: client.name_en,
    source: client.source, case_type: b.case_type, settings: b.settings, status: 'Lead', current_stage: 'consult',
    clinic_id: clinic?.id || null, clinic: clinic?.name, clinic_tz: clinic?.timezone || 'America/Los_Angeles', clinic_contacts: clinic?.contacts || [],
    owner: ME.display_name, template_name: t.name, template_version: 1, key_dates: {}, opened_at: nowIso(), people: client.people,
  };
  DATA[`/cases/${id}`] = { case: c, stages: t.definition.stages, settingsDef: t.definition.settings, steps, progress: progressOf(steps),
    docs: [], comms: [], payments: [], trust: [], balance: 0, cycles: [], surrogates: [], batches: [], attempts: [], appts: [], clearances: [] };
  DATA['/cases'].push({ id, code, case_type: b.case_type, status: 'Lead', current_stage: 'consult', settings: b.settings, key_dates: {},
    client_name: c.name_zh, clinic: c.clinic, owner: c.owner, done: 0, total: steps.length, next_due: null, next_step: steps[0]?.name });
  client.cases.push({ id, code, case_type: b.case_type, status: 'Lead', clinic: clinic?.name || null });
  MAILCTX[`case_id=${id}`] = { ref: code, patient: `${client.people[0]?.name_en || 'our client'} (ref ${code})`, docs: [] };
  pushUpdate('ivf', code, { from: '', to: 'Lead' }, 'status');
  void CASE_TEMPLATE_NAME;
  return { id, code };
}

// ───────── 选定 / 更换捐献者 → 新建捐卵周期，两边联动 ─────────
function pickDonor(caseId, donorId) {
  const cd = DATA[`/cases/${caseId}`];
  const dd = DATA[`/donors/${donorId}`];
  if (!dd || dd.donor.kind !== 'egg') throw new DemoError('只能选捐卵捐献者');
  if (dd.donor.status !== 'Candidate') throw new DemoError(`捐献者当前状态是 ${dd.donor.status}，不能接新周期`);

  // 换人：旧周期记"已取消"，客户案例上的镜像断开，记录保留
  for (const old of cd.cycles.filter((y) => !['Closed', 'Cancelled'].includes(y.status))) {
    old.status = 'Cancelled';
    const od = DATA[`/cycles/${old.id}`];
    if (od) {
      od.cycle.status = 'Cancelled';
      od.cycle.cancelled_reason = '客户换捐献者';
      const oldIds = new Set(od.steps.map((x) => x.id));
      for (const s of cd.steps) if (s.mirror_of && oldIds.has(s.mirror_of)) Object.assign(s, { mirror_of: null, mirror: null, missing: [] });
      const oldDonor = DATA[`/donors/${od.cycle.donor_id}`];
      if (oldDonor) for (const y of oldDonor.cycles) if (y.id === old.id) y.status = 'Cancelled';
    }
    pushUpdate('donor', old.code, { from: '', to: 'Cancelled' }, 'status');
  }

  const id = nextKey('/cycles/');
  const code = `Y${pad(maxNum(allDetails().filter((d) => d.cycle).map((d) => d.cycle.code)) + 1, 4)}`;
  const settings = { match_target: 'ip', travel: 'yes' };
  const steps = buildSteps('egg_cycle', settings);
  const rec = steps.find((s) => s.key === 'recommend');
  if (rec) Object.assign(rec, { status: 'done', done_at: nowIso(), done_by: ME.display_name, note: '客户在 ivf 门户选定', missing: [] });

  // 两边联动：shared.key 相同的步骤，owner 那边是主，另一边是只读镜像
  for (const c of cd.steps.filter((s) => s.shared)) {
    const y = steps.find((s) => s.shared?.key === c.shared.key);
    if (!y) continue;
    const [master, mirror, side, sideCode] = c.shared.owner === 'ivf' ? [c, y, 'ivf', cd.case.code] : [y, c, 'donor', code];
    Object.assign(mirror, { mirror_of: master.id, mirror: { side, code: sideCode }, missing: [] });
    if (master.status !== 'todo') Object.assign(mirror, { status: 'done', done_at: master.done_at, done_by: master.done_by });
  }

  const t = TEMPLATES.egg_cycle;
  const cycle = { id, code, donor_id: dd.donor.id, donor_code: dd.donor.code, kind: 'egg', match_target: 'ip', case_id: cd.case.id, case_code: cd.case.code,
    ip_coordinator: cd.case.owner, clinic_id: cd.case.clinic_id, clinic: cd.case.clinic, settings, status: 'Proposed', key_dates: {}, opened_at: nowIso() };
  DATA[`/cycles/${id}`] = { cycle, stages: t.definition.stages, steps, progress: progressOf(steps), appts: [], payments: [], lots: [] };
  const brief = { id, code, status: 'Proposed', key_dates: {}, donor_code: dd.donor.code, profile: dd.donor.profile, proven: dd.donor.proven,
    cycles_done: dd.donor.cycles_done, next_step: progressOf(steps).next_step, case_code: cd.case.code, match_target: 'ip', opened_at: cycle.opened_at };
  cd.cycles.unshift(brief);
  dd.cycles.unshift({ ...brief });
  for (const row of DATA['/donors']) if (row.id === dd.donor.id) row.active_cycle = code;
  refreshSummary(cd);
  pushUpdate('donor', code, { step: `客户 ${cd.case.code} 已选定 ${dd.donor.code}，自动新建周期`, from: 'ivf' });
  return { id, code };
}

// ───────── 新线索（捐献者） ─────────
function createDonor(b) {
  if (!b.legal_name?.trim()) throw new DemoError('姓名必填');
  const id = nextKey('/donors/');
  const code = `D${pad(maxNum(DATA['/donors'].map((r) => r.code)) + 1, 3)}`;
  const steps = buildSteps('donor_onboarding', {});
  const donor = { id, code, kind: b.kind, status: 'Lead', listed: false, profile: b.profile || {}, proven: false, cycles_done: 0,
    region: b.region || '', fee_cents: null, funnel_stage: 'lead', created_at: nowIso() };
  DATA[`/donors/${id}`] = { donor, identity: { legal_name: b.legal_name.trim(), phone: b.phone || '', email: '' }, steps, progress: progressOf(steps), cycles: [], docs: [], comms: [] };
  const row = { id, code, kind: b.kind, status: 'Lead', funnel_stage: 'lead', listed: false, profile: donor.profile, proven: false, cycles_done: 0,
    region: donor.region, fee_cents: null, legal_name: b.legal_name.trim(), active_cycle: null, next_step: steps[0]?.name, created_at: donor.created_at };
  DATA['/donors'].push(row);
  DATA['/funnel'].unshift({ ...row });
  pushUpdate('donor', code, { from: '', to: 'Lead' }, 'status');
  return { id, code };
}

// ───────── 登录 / 员工与权限 ─────────
const PW = 'meqilin2026';
const passwords = {};
function login(b) {
  const u = DATA['/users'].find((x) => x.username === String(b.username || '').trim().toLowerCase() && x.active);
  if (!u || (passwords[u.id] || PW) !== b.password) throw new DemoError('用户名或密码不对', null, 401);
  ME = withPerms(u);
  return { ok: true };
}
const PORTALS = ['ivf', 'donor'];
const logStaff = (action, target, detail) => DATA['/staff-log'].unshift({ id: nextId++, action, detail, at: nowIso(), by_name: ME.display_name, target: target.display_name });
function adminOnly() { if (ME.role !== 'admin') throw new DemoError('只有管理员可以操作', null, 403); }
function createUser(b) {
  adminOnly();
  const username = String(b.username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,32}$/.test(username)) throw new DemoError('用户名用 2–32 位小写字母、数字、点、横线', null, 400);
  if (!String(b.display_name || '').trim()) throw new DemoError('姓名必填', null, 400);
  if (String(b.password || '').length < 8) throw new DemoError('初始密码至少 8 位', null, 400);
  if (DATA['/users'].some((u) => u.username === username)) throw new DemoError('用户名已存在');
  const portals = PORTALS.filter((p) => (b.portals || PORTALS).includes(p));
  if (!portals.length) throw new DemoError('至少开通一个门户', null, 400);
  const u = { id: nextId++, username, display_name: b.display_name.trim(), role: b.role, portals, active: true, created_at: nowIso(), last_login: null,
    permissions: b.role === 'admin' ? [] : (b.permissions || []).filter((k) => PERMISSION_KEYS.includes(k)) };
  DATA['/users'].push(u);
  passwords[u.id] = String(b.password);
  logStaff('create', u, { role: u.role, permissions: u.permissions, portals });
  return u;
}
function patchUser(id, b) {
  adminOnly();
  const u = DATA['/users'].find((x) => x.id === id);
  if (!u) throw new DemoError('员工不存在', null, 404);
  const self = id === ME.id;
  if (self && ((b.role && b.role !== 'admin') || b.active === false)) throw new DemoError('不能停用自己或取消自己的管理员身份', null, 400);
  const next = {
    display_name: b.display_name !== undefined ? String(b.display_name).trim() || u.display_name : u.display_name,
    role: b.role || u.role,
    portals: b.portals !== undefined ? PORTALS.filter((p) => b.portals.includes(p)) : u.portals,
    permissions: b.permissions !== undefined ? [...new Set(b.permissions.filter((k) => PERMISSION_KEYS.includes(k)))] : u.permissions,
    active: b.active !== undefined ? Boolean(b.active) : u.active,
  };
  if (!next.portals.length) throw new DemoError('至少开通一个门户', null, 400);
  if (u.role === 'admin' && (next.role !== 'admin' || !next.active) && !DATA['/users'].some((x) => x.id !== id && x.role === 'admin' && x.active)) {
    throw new DemoError('系统里至少要留一位在用的管理员', null, 400);
  }
  if (b.password !== undefined && String(b.password).length < 8) throw new DemoError('新密码至少 8 位', null, 400);
  const changed = Object.keys(next).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(u[k]));
  const detail = { changed: b.password !== undefined ? [...changed, 'password'] : changed,
    ...(changed.includes('permissions') ? { from: u.permissions, to: next.permissions } : {}) };
  Object.assign(u, next);
  if (b.password !== undefined) passwords[u.id] = String(b.password);
  logStaff('update', u, detail);
  return { id, ...next };
}

// ───────── 客户 ─────────
const CONTACT = ['wechat', 'phone', 'email'];
const hide = (row) => Object.fromEntries(CONTACT.filter((k) => k in row).map((k) => [k, row[k] ? '***' : row[k]]));
const hidePeople = (people) => (people || []).map((x) => ({ ...x, ...hide(x), wecom_external_userid: x.wecom_external_userid ? '***' : null }));
const masked = (rows) => (can('client.contact') ? rows : rows.map((r) => ({ ...r, ...hide(r), people: hidePeople(r.people) })));
const allPeople = () => DATA['/clients'].flatMap((r) => r.people.map((x) => ({ person: x, client: r })));
const personById = (id) => allPeople().find((x) => x.person.id === Number(id));
const casePeople = (caseId) => DATA[`/cases/${caseId}`]?.case.people || [];
function patchClient(id, b) {
  const row = DATA['/clients'].find((r) => r.id === id);
  if (!row) throw new DemoError('客户不存在', null, 404);
  if ('name_zh' in b && !String(b.name_zh).trim()) throw new DemoError('家庭称呼不能为空', null, 400);
  const fields = ['name_zh', 'name_en', 'country', 'language', 'source', 'notes'].filter((k) => k in b);
  for (const k of fields) row[k] = String(b[k] ?? '').trim() || null;
  const touched = [];
  (b.people || []).forEach((x, i) => {
    const clean = cleanPerson(x, i);
    let p = x.id ? row.people.find((y) => y.id === Number(x.id)) : null;
    if (x.id && !p) throw new DemoError('成员不属于这个客户', null, 400);
    if (!p) { p = { id: nextId++, wechat: null, phone: null, email: null, wecom_external_userid: null }; row.people.push(p); }
    Object.assign(p, clean, { sort: i + 1 });
    touched.push(p);
  });
  row.people.sort((a, c) => a.sort - c.sort);
  for (const p of touched) syncPerson(p);
  for (const c of row.cases) {
    const d = DATA[`/cases/${c.id}`];
    if (d) { d.case.people = row.people; for (const k of fields) if (k in d.case) d.case[k] = row[k]; }
    if (fields.includes('name_zh')) for (const r of DATA['/cases']) if (r.id === c.id) r.client_name = row.name_zh;
  }
  return { id, code: row.code };
}
function deletePerson(id) {
  const hit = personById(id);
  if (!hit) throw new DemoError('成员不存在', null, 404);
  const used = allDetails().some((d) => (d.steps || []).some((x) => x.person_id === id) || (d.docs || []).some((x) => x.person_id === id)) || DOSES.some((x) => x.person_id === id);
  if (used) throw new DemoError('这个人名下已经有步骤、文件或用药，不能删。可以改名字或联系方式', null, 409);
  hit.client.people.splice(hit.client.people.indexOf(hit.person), 1);
  return { ok: true };
}

// ───────── 打针微信提醒（和后端 wechat.js 一样，状态存在每一针上） ─────────
const KIND_VERB = { injection: '打', oral: '吃', patch: '贴', other: '用' };
const TZ_LABEL = { 'America/Los_Angeles': '美西', 'America/Tijuana': '蒂华纳', 'America/New_York': '美东', 'Asia/Shanghai': '北京' };
const clock = (iso, tz) => new Intl.DateTimeFormat('zh-CN', { timeZone: tz, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
function reminderText(dose, person) {
  const bj = dose.timezone === 'Asia/Shanghai' ? '' : `（北京 ${clock(dose.starts_at, 'Asia/Shanghai')}）`;
  const what = dose.kind === 'appointment' ? `按时到诊所：${dose.drug}` : `${KIND_VERB[dose.kind] || '用'} ${dose.drug}${dose.dose ? ` ${dose.dose}` : ''}`;
  return `【美麒麟提醒】${person.name_zh}您好，${TZ_LABEL[dose.timezone] || '当地'}时间 ${clock(dose.starts_at, dose.timezone)}${bj}请${what}。`
    + `${dose.notes ? `\n注意：${dose.notes}` : ''}\n完成后回复"已打"，有任何问题随时联系我们。`;
}
function scheduleDose(dose) {
  const p = personById(dose.person_id)?.person;
  if (!p?.remind || dose.status !== 'planned' || dose.reminder_status === 'sent') return false;
  const at = new Date(new Date(dose.starts_at).getTime() - p.remind_lead_min * 60000);
  if (at.getTime() < Date.now() - 10 * 60000) return false;
  Object.assign(dose, { reminder_id: dose.reminder_id || nextId++, reminder_status: 'pending', reminder_at: at.toISOString(), reminder_channel: 'manual' });
  return true;
}
function syncPerson(p) {
  for (const d of DOSES.filter((x) => x.person_id === p.id)) {
    if (!p.remind) { if (d.reminder_status === 'pending') d.reminder_status = 'cancelled'; } else if (new Date(d.starts_at) > new Date()) scheduleDose(d);
  }
}
function dueReminders(hours) {
  const until = Date.now() + hours * 3600000;
  return DOSES.filter((d) => ['pending', 'failed'].includes(d.reminder_status) && new Date(d.reminder_at).getTime() <= until && new Date(d.starts_at).getTime() > Date.now() - 12 * 3600000)
    .sort((a, b) => a.reminder_at.localeCompare(b.reminder_at)).map((d) => {
      const p = personById(d.person_id)?.person || { name_zh: '' };
      return { id: d.reminder_id, dose_id: d.id, person_id: d.person_id, send_at: d.reminder_at, status: d.reminder_status, channel: 'manual', text: reminderText(d, p),
        person_name: p.name_zh, wechat: can('client.contact') ? p.wechat : (p.wechat ? '***' : null), drug: d.drug, dose: d.dose, starts_at: d.starts_at, kind: d.kind,
        case_id: d.case_id, case_code: d.case_id ? DATA[`/cases/${d.case_id}`]?.case.code : null };
    });
}
function markReminder(id, status) {
  if (!['sent', 'cancelled'].includes(status)) throw new DemoError('状态不对', null, 400);
  const d = DOSES.find((x) => x.reminder_id === id && ['pending', 'failed'].includes(x.reminder_status));
  if (!d) throw new DemoError('这条提醒已经处理过了', null, 409);
  d.reminder_status = status;
  if (status === 'sent' && d.case_id) {
    const p = personById(d.person_id)?.person;
    DATA[`/cases/${d.case_id}`]?.comms.unshift({ id: nextId++, channel: 'wechat', counterparty: 'client', summary_zh: `打针提醒已发：${reminderText(d, p).split('\n')[0].replace('【美麒麟提醒】', '')}`, occurred_at: nowIso(), by_name: ME.display_name });
  }
  return { ok: true };
}
const peopleOfOwner = (o) => (o.case_id ? casePeople(o.case_id) : []);
function resolvePerson(o, pid, fromMessage) {
  const people = peopleOfOwner(o);
  if (!people.length) return null;
  if (pid) { if (!people.some((x) => x.id === Number(pid))) throw new DemoError('这个人不在这个家庭里', null, 400); return Number(pid); }
  if (fromMessage) return fromMessage;
  return (people.find((x) => x.sex === 'F') || people[0]).id;
}

// ───────── 对接诊所 ─────────
const LIVE = (s) => !['Closed', 'Cancelled', 'Withdrawn'].includes(s);
function orgCounts(o) {
  const cases = allDetails().filter((d) => d.case?.clinic_id === o.id);
  const cycles = allDetails().filter((d) => d.cycle?.clinic_id === o.id);
  return { ...o, total_cases: cases.length, active_cases: cases.filter((d) => LIVE(d.case.status)).length, active_cycles: cycles.filter((d) => LIVE(d.cycle.status)).length };
}
function orgDetail(id) {
  const org = DATA['/orgs'].find((o) => o.id === id);
  if (!org) throw new DemoError('机构不存在', null, 404);
  const cases = allDetails().filter((d) => d.case?.clinic_id === id).map((d) => ({ id: d.case.id, code: d.case.code, case_type: d.case.case_type, status: d.case.status, client_name: d.case.name_zh }));
  const cycles = allDetails().filter((d) => d.cycle && (d.cycle.clinic_id === id || d.cycle.bank_org_id === id)).map((d) => ({ id: d.cycle.id, code: d.cycle.code, status: d.cycle.status, donor_code: d.cycle.donor_code }));
  const donors = allDetails().filter((d) => d.donor && !d.cycle && d.donor.clinic_id === id).map((d) => ({ id: d.donor.id, code: d.donor.code, kind: d.donor.kind, status: d.donor.status }));
  const mail = (DATA.mail || []).filter((m) => m.org_id === id).sort((a, b) => b.id - a.id).slice(0, 30)
    .map((m) => ({ ...m, ref: codeFor(ownerOf(m)), unfiled: m.files.filter((f) => f.status === 'unfiled').length }));
  return { org, cases: cases.sort((a, b) => b.code.localeCompare(a.code)), cycles, donors: donors.sort((a, b) => a.code.localeCompare(b.code)), mail };
}
function saveOrg(id, b) {
  const cur = id ? DATA['/orgs'].find((o) => o.id === id) : null;
  if (id && !cur) throw new DemoError('机构不存在', null, 404);
  const { org, error } = normalizeOrg({ ...(cur || {}), ...b });
  if (error) throw new DemoError(error, null, 400);
  if (cur) Object.assign(cur, org, { updated_at: nowIso() });
  else DATA['/orgs'].push({ id: nextId++, ...org, created_at: nowIso(), updated_at: nowIso() });
  // 案例 / 周期上显示的诊所名和联系人一起更新
  const row = cur || DATA['/orgs'].at(-1);
  for (const d of allDetails()) {
    if (d.case?.clinic_id === row.id) Object.assign(d.case, { clinic: row.name, clinic_tz: row.timezone, clinic_contacts: row.contacts });
    if (d.cycle?.clinic_id === row.id) d.cycle.clinic = row.name;
  }
  return row;
}

// ───────── 诊所邮件、来件归档、打针日历 ─────────
// 和后端 src/routes/mail.js 一样的接口。演示版不发真邮件（相当于"发件箱"模式），回信用"模拟诊所回信"生成；解析用规则版。
// 家庭成员：案例页和"全部客户"用同一份，改一处两边都变
for (const r of DATA['/clients']) for (const c of r.cases) { const d = DATA[`/cases/${c.id}`]; if (d) d.case.people = r.people; }
const MAIL = DATA.mail || [];
const DOSES = DATA.doses || [];
const PARSES = DATA.parses || [];
const MAILCTX = DATA.mailctx || {};
const DOCS = new Map();
for (const c of Object.values(MAILCTX)) for (const x of c.docs) DOCS.set(x.id, x);
for (const m of MAIL) m.files = m.files.map((f) => { if (DOCS.has(f.id)) Object.assign(DOCS.get(f.id), f); else DOCS.set(f.id, f); return DOCS.get(f.id); });
const OWNER_KEYS = ['case_id', 'donor_id', 'donor_cycle_id'];
const ownerOf = (o) => Object.fromEntries(OWNER_KEYS.map((k) => [k, Number(o[k]) || null]));
const ownerStr = (o) => OWNER_KEYS.filter((k) => o[k]).map((k) => `${k}=${o[k]}`).join('&');
const detailOf = (o) => (o.case_id ? DATA[`/cases/${o.case_id}`] : o.donor_cycle_id ? DATA[`/cycles/${o.donor_cycle_id}`] : DATA[`/donors/${o.donor_id}`]);
const cyclesOfDonor = (id) => (DATA[`/donors/${id}`]?.cycles || []).map((y) => y.id);
const belongs = (row, o) => (o.case_id ? row.case_id === o.case_id : o.donor_cycle_id ? row.donor_cycle_id === o.donor_cycle_id
  : row.donor_id === o.donor_id || cyclesOfDonor(o.donor_id).includes(row.donor_cycle_id));
const clinicIdOf = (d) => d.case?.clinic_id ?? d.cycle?.clinic_id ?? d.donor?.clinic_id ?? null;
const localToday = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
function zonedIso(date, time, tz) {
  const guess = Date.parse(`${date}T${time || '09:00'}:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const asLocal = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return new Date(guess - (asLocal - guess)).toISOString();
}
function mailContext(o) {
  const d = detailOf(o);
  const base = MAILCTX[ownerStr(o)];
  if (!d || !base) throw new DemoError('演示数据里没有这一页', null, 404);
  const clinic = DATA['/orgs'].find((x) => x.id === clinicIdOf(d)) || null;
  const steps = d.steps.filter((s) => !s.mirror);
  return {
    ...base, clinic_id: clinic?.id ?? null, clinic: clinic && { id: clinic.id, name: clinic.name, city: clinic.city, timezone: clinic.timezone, contacts: clinic.contacts },
    missing: steps.filter((s) => s.status === 'todo').flatMap((s) => s.missing.map((m) => ({ step_id: s.id, step_name: s.name, person_id: s.person_id || null, label: m.label, cat: m.cat, due_at: s.due_at }))),
    steps: steps.map((s) => ({ id: s.id, name: s.name, status: s.status, person_id: s.person_id || null, required: s.required, missing: s.missing.map((m) => m.label) })),
    people: peopleOfOwner(o).map((x) => ({ id: x.id, sex: x.sex, name_zh: x.name_zh, name_en: x.name_en })),
    patients: Object.fromEntries(peopleOfOwner(o).map((x) => [x.id, `${x.name_en || d.case?.name_en || 'our client'} (ref ${codeOf(d)})`])),
    sender: ME.display_name, mode: 'outbox', ai: false,
  };
}
const messagesOf = (o) => MAIL.filter((m) => belongs(m, o)).sort((a, b) => (b.thread_id || b.id) - (a.thread_id || a.id) || a.id - b.id)
  .map((m) => ({ ...m, parse: PARSES.filter((p) => p.message_id === m.id).map((p) => ({ id: p.id, message_id: p.message_id, status: p.status, engine: p.engine, summary: p.result.summary_zh, n: p.result.items.length }))[0] || null }));
const codeFor = (o) => codeOf(detailOf(o));
const ext = (n) => (String(n).match(/\.[a-z0-9]+$/i) || ['.pdf'])[0].toLowerCase();
const clean = (x) => String(x).replace(/\s+/g, '').replace(/\.[^.]+$/, '');

function setClinic(kind, id, clinicId) {
  const org = DATA['/orgs'].find((x) => x.id === Number(clinicId) && x.kind === 'clinic');
  if (!org) throw new DemoError('请选一家诊所', null, 400);
  const d = DATA[`/${kind}/${id}`];
  if (!d) throw new DemoError('不存在', null, 404);
  const row = d.case || d.cycle || d.donor;
  Object.assign(row, { clinic_id: org.id, clinic: org.name });
  if (d.case) Object.assign(d.case, { clinic_tz: org.timezone, clinic_contacts: org.contacts });
  return { ok: true };
}

function sendMail(form) {
  const b = JSON.parse(form.get('data') || '{}');
  const o = ownerOf(b);
  const ctx = mailContext(o);
  if (!ctx.clinic) throw new DemoError('还没设置对接诊所，请先选诊所', null, 400);
  const allowed = ctx.clinic.contacts.map((c) => String(c.email || '').toLowerCase()).filter(Boolean);
  const to = [...new Set((b.to || []).map((e) => String(e).trim().toLowerCase()))];
  if (!to.length) throw new DemoError('请选收件人（诊所联系人里有邮箱的）', null, 400);
  const outside = to.filter((e) => !allowed.includes(e));
  if (outside.length) throw new DemoError(`只能发给这家诊所登记的联系人：${outside.join('、')} 不在联系人里`, null, 400);
  if (!String(b.subject || '').trim() || !String(b.body || '').trim()) throw new DemoError('主题和正文都要写', null, 400);
  const files = form.getAll('files');
  if (files.length) need('step.work');
  const attached = (b.attach_doc_ids || []).map((id) => DOCS.get(Number(id))).filter(Boolean);
  for (const x of attached) if (x.sensitive && !can('doc.sensitive')) throw new DemoError(`${x.file_name} 是敏感文件，需要"打开敏感文件"权限才能外发`, null, 403);
  const code = codeFor(o);
  const personId = o.case_id && b.person_id ? resolvePerson(o, b.person_id) : null;
  const personName = personId ? personById(personId)?.person.name_zh : null;
  const fresh = files.map((f) => {
    const doc = { id: nextId++, ...o, person_id: personId, category: 'comms', label: `发给诊所：${f.name}`, original_name: f.name, status: 'filed', sensitive: false, mime: f.type,
      file_name: `${code}_沟通记录_发给诊所_${clean(f.name)}_${today}${ext(f.name)}`, uploaded_at: nowIso() };
    DOCS.set(doc.id, doc); MAILCTX[ownerStr(o)].docs.unshift(doc); detailOf(o).docs?.unshift(doc);
    return doc;
  });
  const msg = { id: nextId++, ...o, org_id: ctx.clinic.id, thread_id: b.thread_id || null, direction: 'out', kind: b.kind || 'other',
    ref_token: Math.random().toString(36).slice(2, 12), from_addr: 'care@meqilin.com', to_addrs: to, cc_addrs: [], subject: b.subject.trim(), body: b.body,
    requested: b.requested || [], status: 'outbox', by_name: ME.display_name, created_at: nowIso(), files: [...attached, ...fresh], person_id: personId, person_name: personName };
  MAIL.push(msg);
  const d = detailOf(o);
  d.comms?.unshift({ id: nextId++, channel: 'email', counterparty: 'clinic', summary_zh: `给诊所发邮件：${msg.subject}`, occurred_at: nowIso(), by_name: ME.display_name });
  if (d.case) d.mail_count = (d.mail_count || 0) + 1;
  return msg;
}

function makeParse(o, { text, document_id, message_id, person_id }, auto = false) {
  const d = detailOf(o);
  const tz = DATA['/orgs'].find((x) => x.id === clinicIdOf(d))?.timezone || 'America/Los_Angeles';
  let src = String(text || '');
  if (!src.trim() && message_id) src = MAIL.find((m) => m.id === Number(message_id))?.body || '';
  if (!src.trim()) throw new DemoError(document_id ? '这个文件需要 AI 才能读（PDF / 图片）。演示版没有 AI，请把说明文字粘贴进来' : '没有可解析的文字', null, 400);
  const r = parseInstructionRules(src, localToday(tz));
  if (auto && !r.items.length) return null;
  const msgPerson = message_id ? MAIL.find((x) => x.id === Number(message_id))?.person_id : null;
  const p = { id: nextId++, ...o, person_id: resolvePerson(o, person_id, msgPerson), document_id: Number(document_id) || null, message_id: Number(message_id) || null, engine: 'rules', model: null, timezone: tz, status: 'draft', created_at: nowIso(),
    result: { ...r, warnings: ['在线演示版用的是规则解析（正式系统配置 AI 后由 Claude 解析，PDF 和图片也能读），请仔细核对', ...r.warnings] } };
  PARSES.unshift(p);
  return p;
}

function simulateReply(id) {
  const orig = MAIL.find((m) => m.id === id);
  if (!orig || orig.direction !== 'out') throw new DemoError('只能模拟对已发邮件的回信', null, 404);
  const org = DATA['/orgs'].find((x) => x.id === orig.org_id);
  const contact = org.contacts.find((c) => c.email && orig.to_addrs.includes(c.email.toLowerCase())) || org.contacts[0] || {};
  const reply = simulatedReply(orig, contact, localToday(org.timezone));
  const o = ownerOf(orig);
  const code = codeFor(o);
  const docs = reply.files.map((f) => {
    const doc = { id: nextId++, ...o, person_id: orig.person_id || null, category: 'unfiled', label: f.name, original_name: f.name, status: 'unfiled', sensitive: false, mime: f.mime, step_id: null,
      file_name: `${code}_待归档_诊所来件_${f.name}`, uploaded_at: nowIso(), case_code: code, source_org: org.name };
    DOCS.set(doc.id, doc); MAILCTX[ownerStr(o)].docs.unshift(doc); detailOf(o).docs?.unshift(doc); DATA['/documents/unfiled'].unshift(doc);
    return doc;
  });
  const msg = { id: nextId++, ...o, org_id: org.id, thread_id: orig.thread_id || orig.id, direction: 'in', kind: 'reply', ref_token: null,
    from_addr: `${contact.name || 'Clinic'} <${contact.email || ''}>`, to_addrs: ['care@meqilin.com'], cc_addrs: [], subject: `Re: ${orig.subject}`, body: reply.body,
    requested: [], status: 'received', by_name: null, created_at: nowIso(), files: docs, person_id: orig.person_id || null, person_name: orig.person_name || null };
  MAIL.push(msg);
  const d = detailOf(o);
  if (d.case) d.mail_count = (d.mail_count || 0) + 1;
  pushUpdate(d.case ? 'ivf' : 'donor', code, { step: `诊所回信：${msg.subject}${docs.length ? ` · ${docs.length} 个附件待归档` : ''}` });
  const looks = looksLikeInstruction(`${msg.subject}\n${msg.body}`) || docs.some((x) => looksLikeInstruction(x.original_name));
  const parse = looks ? makeParse(o, { message_id: msg.id }, true) : null;
  return { message_id: msg.id, attachments: docs.length, parse_id: parse?.id || null };
}

function fileDoc(id, b) {
  const doc = DOCS.get(id) || DATA['/documents/unfiled'].find((x) => x.id === id);
  if (!doc) throw new DemoError('文件不存在', null, 404);
  const o = ownerOf(doc);
  let cat = b.category;
  let label = String(b.label || '').trim();
  let step = null;
  let d = detailOf(o);
  if (b.step_id) {
    const hit = findStep(b.step_id);
    if (!hit) throw new DemoError('步骤不存在', null, 404);
    if (hit.s.mirror_of) throw new DemoError('共享步骤的文件请在另一边归档', null, 400);
    step = hit.s; d = hit.d;
    cat = step.required.find((r) => r.label === label)?.cat || cat;
  }
  if (!cat) throw new DemoError('请选要归到哪一步，或选一个类别', null, 400);
  if (!label) label = clean(doc.original_name || doc.label);
  Object.assign(doc, { status: 'filed', category: cat, label, step_id: step?.id || null, step_name: step?.name || null,
    file_name: `${codeOf(d)}_${ALL_CATEGORIES[cat] || cat}_${clean(label)}_${today}${ext(doc.original_name || doc.file_name)}` });
  DATA['/documents/unfiled'] = DATA['/documents/unfiled'].filter((x) => x.id !== id);
  for (const x of allDetails()) if (x.docs) { const i = x.docs.findIndex((y) => y.id === id); if (i >= 0) x.docs[i] = doc; }
  if (step) {
    step.docs.push(doc);
    step.missing = step.missing.filter((m) => m.label !== label);
    for (const db of dashboards()) for (const t of [...db.todo.overdue, ...db.todo.today, ...db.uploads]) if (t.id === step.id) t.missing = step.missing.map((m) => m.label);
  }
  uploadedToday.push(doc.file_name);
  return doc;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
function importDoses(id, items, personId) {
  const p = PARSES.find((x) => x.id === id);
  if (!p) throw new DemoError('解析记录不存在', null, 404);
  if (p.status !== 'draft') throw new DemoError('这份说明已经处理过了', null, 409);
  const rows = (items || []).filter((x) => x && /^\d{4}-\d{2}-\d{2}$/.test(x.date) && String(x.drug || '').trim());
  if (!rows.length) throw new DemoError('没有可导入的条目（每条至少要有日期和药名）', null, 400);
  for (const x of rows) if (x.time && !TIME_RE.test(x.time)) throw new DemoError(`时间格式不对：${x.time}（用 24 小时制 HH:MM）`, null, 400);
  const o = ownerOf(p);
  const ref = codeFor(o);
  if (o.case_id) p.person_id = resolvePerson(o, personId || p.person_id);
  const person = p.person_id ? personById(p.person_id)?.person : null;
  for (const x of rows) {
    const dose = { id: nextId++, ...o, parse_id: p.id, kind: ['injection', 'oral', 'patch', 'appointment', 'other'].includes(x.kind) ? x.kind : 'other', drug: String(x.drug).trim(),
      dose: x.dose || null, route: x.route || null, on_date: x.date, at_time: x.time || null, timezone: p.timezone, starts_at: zonedIso(x.date, x.time, p.timezone),
      notes: x.notes_zh || null, status: 'planned', done_by_name: null, person_id: person?.id || null, person_name: person?.name_zh || null };
    DOSES.push(dose);
    scheduleDose(dose);
    DATA['/calendar'].events.push({ id: `med-${dose.id}`, at: dose.starts_at, timezone: dose.timezone, color: 'med', ref, title: `${dose.drug}${dose.dose ? ` ${dose.dose}` : ''}`,
      key_day: dose.kind === 'appointment', case_id: o.case_id, donor_cycle_id: o.donor_cycle_id, step_id: null });
  }
  DOSES.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  p.status = 'imported';
  const d = detailOf(o);
  if (d?.case) d.dose_count = (d.dose_count || 0) + rows.length;
  return { imported: rows.length };
}

function doseStatus(id, status) {
  const i = DOSES.findIndex((x) => x.id === id);
  if (i < 0) throw new DemoError('不存在', null, 404);
  if (status === 'delete') {
    DOSES.splice(i, 1);
    DATA['/calendar'].events = DATA['/calendar'].events.filter((e) => e.id !== `med-${id}`);
    return { ok: true };
  }
  if (!['planned', 'done', 'missed'].includes(status)) throw new DemoError('状态不对', null, 400);
  Object.assign(DOSES[i], { status, done_by_name: status === 'planned' ? null : ME.display_name });
  if (status === 'planned') scheduleDose(DOSES[i]); else if (DOSES[i].reminder_status === 'pending') DOSES[i].reminder_status = 'cancelled';
  return { ok: true };
}

function handleMail(method, path, q, body) {
  let m;
  if (method === 'GET') {
    if (path === '/clinic-mail/context') return mailContext(ownerOf(q));
    if (path === '/clinic-messages') return messagesOf(ownerOf(q));
    if (path === '/med-doses') {
      const o = ownerOf(q);
      const people = peopleOfOwner(o).map((x) => ({ id: x.id, sex: x.sex, name_zh: x.name_zh, remind: x.remind, remind_lead_min: x.remind_lead_min, has_wechat: Boolean(x.wechat), on_wecom: Boolean(x.wecom_external_userid) }));
      return { doses: DOSES.filter((x) => belongs(x, o)), parses: PARSES.filter((x) => belongs(x, o)).slice(0, 20), people, today, ai: false, wechat: 'manual' };
    }
    if (path === '/wechat-reminders') {
      const rows = dueReminders(Math.min(Number(q.hours) || 3, 48));
      return { mode: 'manual', rows: q.case_id ? rows.filter((r) => r.case_id === Number(q.case_id)) : rows };
    }
    if ((m = path.match(/^\/instructions\/(\d+)$/))) {
      const p = PARSES.find((x) => x.id === Number(m[1]));
      if (!p) throw new DemoError('不存在', null, 404);
      return { ...p, people: p.case_id ? casePeople(p.case_id).map((x) => ({ id: x.id, sex: x.sex, name_zh: x.name_zh })) : [] };
    }
    return undefined;
  }
  if (method === 'PATCH') {
    if ((m = path.match(/^\/cases\/(\d+)\/clinic$/))) { need('client.edit'); return setClinic('cases', m[1], body.clinic_id); }
    if ((m = path.match(/^\/donors\/(\d+)\/clinic$/))) { need('donor.create'); return setClinic('donors', m[1], body.clinic_id); }
    if ((m = path.match(/^\/cycles\/(\d+)\/clinic$/))) { need('step.work'); return setClinic('cycles', m[1], body.clinic_id); }
    if ((m = path.match(/^\/people\/(\d+)\/reminder$/))) {
      need('step.work');
      const p = personById(m[1])?.person;
      if (!p) throw new DemoError('成员不存在', null, 404);
      if (typeof body.remind === 'boolean') p.remind = body.remind;
      if (body.remind_lead_min != null) {
        const lead = Number(body.remind_lead_min);
        if (!(Number.isInteger(lead) && lead >= 0 && lead <= 720)) throw new DemoError('提前时间要在 0–720 分钟之间', null, 400);
        p.remind_lead_min = lead;
      }
      syncPerson(p);
      return { id: p.id, remind: p.remind, remind_lead_min: p.remind_lead_min };
    }
    return undefined;
  }
  if (path === '/clinic-messages') { need('mail.send'); return sendMail(body); }
  if ((m = path.match(/^\/clinic-messages\/(\d+)\/simulate-reply$/))) { need('mail.send'); return simulateReply(Number(m[1])); }
  if ((m = path.match(/^\/documents\/(\d+)\/file$/))) { need('step.work'); return fileDoc(Number(m[1]), body); }
  if (path === '/instructions/parse') {
    need('step.work');
    if (!body.text?.trim() && !body.document_id && !body.message_id) throw new DemoError('请粘贴说明文字，或选一个文件', null, 400);
    return makeParse(ownerOf(body), body);
  }
  if ((m = path.match(/^\/instructions\/(\d+)\/import$/))) { need('step.work'); return importDoses(Number(m[1]), body.items, Number(body.person_id) || null); }
  if ((m = path.match(/^\/wechat-reminders\/(\d+)$/))) { need('step.work'); return markReminder(Number(m[1]), body.status); }
  if ((m = path.match(/^\/med-doses\/(\d+)\/remind$/))) {
    need('step.work');
    const d = DOSES.find((x) => x.id === Number(m[1]));
    if (!d || !scheduleDose(d)) throw new DemoError('没有生成：这个人没开微信提醒，或者时间已经过了', null, 400);
    return { ok: true };
  }
  if ((m = path.match(/^\/instructions\/(\d+)\/discard$/))) {
    need('step.work');
    const p = PARSES.find((x) => x.id === Number(m[1]));
    if (p?.status === 'draft') p.status = 'discarded';
    return { ok: true };
  }
  if ((m = path.match(/^\/med-doses\/(\d+)$/))) { need('step.work'); return doseStatus(Number(m[1]), body.status); }
  return undefined;
}

// ───────── 路由 ─────────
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
  let m;
  const q = Object.fromEntries(new URLSearchParams(qs || ''));
  if (path === '/login') return login(body);
  if (path === '/me') return { user: ME, portal: portal() };
  if (!ME) throw new DemoError('请先登录', null, 401);
  const mailHit = handleMail(method, path, q, body);
  if (mailHit !== undefined) return mailHit;
  if (method === 'GET') {
    if (path === '/clients') return masked(filterList(DATA['/clients'], { q: q.q }, [(r) => r.code, (r) => r.name_zh, (r) => r.name_en, (r) => r.cases.map((c) => c.code), (r) => r.people.map((x) => `${x.name_zh} ${x.name_en || ''}`)]));
    if (path === '/orgs') {
      return DATA['/orgs'].filter((o) => !q.kind || o.kind === q.kind).map(orgCounts)
        .sort((a, b) => a.kind.localeCompare(b.kind) || (a.active === false) - (b.active === false) || a.name.localeCompare(b.name));
    }
    if ((m = path.match(/^\/orgs\/(\d+)$/))) return orgDetail(Number(m[1]));
    if (path === '/users' || path === '/staff-log') { if (ME.role !== 'admin') throw new DemoError('只有管理员可以操作', null, 403); return DATA[path]; }
    if (path === '/funnel' || path === '/donors') return (path === '/donors' ? filterList(DATA['/donors'], q, [(r) => r.code, (r) => r.profile]) : DATA['/funnel']).map((r) => (can('donor.identity') ? r : { ...r, legal_name: null }));
    if ((m = path.match(/^\/donors\/(\d+)$/)) && DATA[path]) return can('donor.identity') ? DATA[path] : { ...DATA[path], identity: null };
    if ((m = path.match(/^\/cases\/(\d+)$/)) && DATA[path] && !can('client.contact')) { const d = DATA[path]; return { ...d, case: { ...d.case, ...hide(d.case), people: hidePeople(d.case.people) } }; }
    if (path === '/dashboard') {
      const db = DATA[`/dashboard@${portal()}`];
      return { ...db, updates: db.updates.slice(0, 15) };
    }
    if (path === '/cases') return filterList(DATA['/cases'], q, [(r) => r.code, (r) => r.client_name]);
    if (path === '/donors') return filterList(DATA['/donors'], q, [(r) => r.code, (r) => r.profile]);
    if (path === '/catalog') return DATA['/catalog'].filter((r) => DATA[`/donors/${r.id}`]?.donor.status === 'Candidate');
    if (path === '/calendar') {
      const from = new Date(q.from), to = new Date(q.to);
      const inRange = (t) => new Date(t) >= from && new Date(t) < to;
      return { events: DATA['/calendar'].events.filter((e) => inRange(e.at)), due: DATA['/calendar'].due.filter((e) => inRange(e.due_at)) };
    }
    if (DATA[path]) return DATA[path];
    throw new DemoError('演示数据里没有这一页');
  }
  if (path === '/logout') { ME = null; return { ok: true }; }
  if (method === 'DELETE') {
    if ((m = path.match(/^\/people\/(\d+)$/))) { need('client.edit'); return deletePerson(Number(m[1])); }
    throw new DemoError('在线演示版不支持这个操作', null, 400);
  }
  if (method === 'PATCH') {
    if ((m = path.match(/^\/clients\/(\d+)$/))) { need('client.edit'); return patchClient(Number(m[1]), body); }
    if ((m = path.match(/^\/orgs\/(\d+)$/))) { need('clinic.edit'); return saveOrg(Number(m[1]), body); }
    if ((m = path.match(/^\/users\/(\d+)$/))) return patchUser(Number(m[1]), body);
  }
  if (path === '/orgs') { need('clinic.edit'); return saveOrg(null, body); }
  if (path === '/users') return createUser(body);
  if (path === '/documents') { need('step.work'); return upload(body); }
  if (path === '/cases') { need('client.edit'); return createCase(body); }
  if (path === '/donors') { need('donor.create'); return createDonor(body); }
  if ((m = path.match(/^\/cases\/(\d+)\/donor$/))) { need('match'); return pickDonor(Number(m[1]), Number(body.donor_id)); }
  if ((m = path.match(/^\/steps\/(\d+)\/complete$/))) { need('step.work'); return complete(m[1], body); }
  if ((m = path.match(/^\/steps\/(\d+)\/na$/))) {
    need('step.work');
    if (!body.reason?.trim()) throw new DemoError('标"不适用"必须写原因');
    const { s, d } = findStep(m[1]);
    if (s.mirror_of) throw new DemoError('共享步骤只读');
    Object.assign(s, { status: 'na', na_reason: body.reason.trim(), done_at: nowIso(), done_by: ME.display_name });
    dropFromDashboards(s.id); refreshSummary(d); syncMirrors(s);
    return { ok: true };
  }
  if (path === '/communications') {
    need('step.work');
    const d = DATA[`/cases/${body.case_id}`];
    const step = body.step_id ? d.steps.find((s) => s.id === Number(body.step_id)) : null;
    d.comms.unshift({ ...body, id: nextId++, occurred_at: nowIso(), by_name: ME.display_name, step_name: step?.name });
    return { ok: true };
  }
  if ((m = path.match(/^\/payments\/(\d+)\/paid$/))) {
    need('payment');
    for (const d of allDetails()) for (const p of d.payments || []) if (p.id === Number(m[1])) p.paid_on = today;
    for (const db of dashboards()) db.payments = db.payments.filter((p) => p.id !== Number(m[1]));
    return { ok: true };
  }
  if (path === '/closeout') {
    const missing = [...DATA['/dashboard@ivf'].uploads].filter((u) => u.missing.length).map((u) => `${u.ref} ${u.name}：${u.missing.join('、')}`);
    for (const x of dashboards()) x.closeout = { closed_at: nowIso() };
    return { uploaded: uploadedToday, missing, tomorrow: [] };
  }
  throw new DemoError('在线演示版不支持这个操作。完整功能请在本地运行：npm start');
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
  patch: (u, b = {}) => request('PATCH', u, b),
  del: (u) => request('DELETE', u),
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
