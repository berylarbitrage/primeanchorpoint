// 在线演示版的 api.js：没有服务器，数据来自 data.json（从真实系统导出的快照 + 流程模板），
// 写操作在浏览器内存里按和后端 src/domain/workflow.js 同样的规则模拟：
// 缺文件不能完成、关卡没过不能完成、上传自动命名归档、按模板新建案例、选捐献者自动新建周期并两边联动。
// 刷新页面恢复原样。由 scripts/build-demo.mjs 复制到 demo-dist/js/api.js。
import { portal } from './router.js';
import { toast } from './ui.js';
import { ALL_CATEGORIES, PERMISSION_KEYS, PROFILE_FIELDS } from './categories.js';
import { normalizeOrg, normalizePerson, normalizeIdentity, langPair } from './validate.js';
import { vttToText } from './vtt.js';
import { makeCode, ymdBeijing, countryCode, checkAddress, LANGUAGES, splitNameEn, displayName } from './intl.js';
import { reminderText, groupDosesByDay, dayReminderText } from './med-text.js';
import { looksLikeInstruction } from './mail-templates.js';
import { parseInstructionRules } from './med-rules.js';
import { simulatedReply } from './demo-replies.js';
import { readAsk, readInquiry } from './inquiry-form.js';
import { CASE_SERVICE_KEYS, INQUIRY_STATUS, caseFromServices } from './services.js';
import { openSlots } from './slots.js';
import { libraryDonor } from './public-donor.js';

// 演示：当作接了招募网站 donor.meiqilin.com（门户登录页、捐献者门户顶上显示回去的链接）
const RECRUIT_URL = 'https://donor.meiqilin.com';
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
// 新编号：前缀-国家-北京日期-三位顺序号，同一天同一种接着排（和后端 src/domain/codes.js 一样）
const codeSeq = {};
function nextCode(prefix, country) {
  const ymd = ymdBeijing();
  const k = `${prefix}-${ymd}`;
  if (!(k in codeSeq)) {
    const used = JSON.stringify([DATA['/cases'], DATA['/clients'], DATA['/donors'], DATA['/orgs'], allDetails().map((d) => d.cycle?.code)]);
    const re = new RegExp(`"${prefix}-[A-Z]{2}-${ymd}-(\\d{3,})"`, 'g');
    codeSeq[k] = Math.max(0, ...[...used.matchAll(re)].map((x) => Number(x[1])));
  }
  codeSeq[k] += 1;
  return makeCode(prefix, country, ymd, codeSeq[k]);
}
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
    if (d.donor.listed && d.donor.status === 'Candidate' && !inCatalog) {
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
  if (!stepId && form.get('category')) {
    // 指定了类别（比如日历里上传监测报告）：直接归档
    const o = ownerOf({ case_id: form.get('case_id'), donor_id: form.get('donor_id'), donor_cycle_id: form.get('donor_cycle_id') });
    const d = detailOf(o);
    if (!d) throw new DemoError('请先选客户或捐献者', null, 400);
    const cat = form.get('category');
    const label = form.get('label') || file.name;
    const pid = Number(form.get('person_id')) || null;
    const who = pid && casePeople(o.case_id).length > 1 ? personById(pid)?.person.name_zh : null;
    const doc = { id: nextId++, ...o, person_id: pid, category: cat, label, status: 'filed', sensitive: false, uploaded_at: nowIso(), mime: file.type, original_name: file.name,
      file_name: `${codeOf(d)}_${ALL_CATEGORIES[cat] || cat}_${who ? `${who}_` : ''}${label.replace(/\s+/g, '')}_${today}${ext}` };
    d.docs?.unshift(doc); DOCS.set(doc.id, doc);
    uploadedToday.push(doc.file_name);
    pushUpdate(d.case ? 'ivf' : 'donor', codeOf(d), { file_name: doc.file_name }, 'upload');
    return doc;
  }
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
function cleanPerson(x, i, countryHint = 'CN') {
  const { person, error } = normalizePerson({ ...x, remind: Boolean(x.remind) }, { canContact: can('client.contact'), countryHint });
  if (error) throw new DemoError(`第 ${i + 1} 位成员：${error}`, null, 400);
  delete person.id;
  return person;
}
const guessSex = (n) => (/女士|小姐|太太/.test(n) ? 'F' : /先生/.test(n) ? 'M' : null);
function createCase(b) {
  if (!TEMPLATES[b.case_type]) throw new DemoError('请选案例类型');
  let client = b.client_id ? DATA['/clients'].find((r) => r.id === Number(b.client_id)) : null;
  if (b.client_id && !client) throw new DemoError('客户不存在', null, 404);
  if (!client) {
    const raw = b.people?.length ? b.people : String(b.name_zh || '').split(/\s*[&＆、]\s*/).filter(Boolean).map((n, i) => ({ name_zh: n, sex: guessSex(n), wechat: i ? '' : b.wechat, phone: i ? '' : b.phone, email: i ? '' : b.email }));
    if (!raw.length) throw new DemoError('至少填一位客户的称呼');
    const country = countryCode(b.country) || 'CN';
    const people = raw.map((x, i) => cleanPerson(x, i, country)).map((x, i) => ({ id: nextId++, sort: i + 1, wechat: null, phone: null, whatsapp: null, email: null, address: null, wecom_external_userid: null, ...x }));
    const code = nextCode('K', country);
    client = { id: nextId++, code, name_zh: String(b.family_name || '').trim() || people.map((x) => x.name_zh).join(' & '), name_en: people.map((x) => x.name_en).filter(Boolean).join(' & ') || null,
      country, language: LANGUAGES[b.language] ? b.language : 'zh',
      source: b.source || null, notes: null, created_at: nowIso(), owner: ME.display_name, last_contact: null, cases: [], people };
    DATA['/clients'].unshift(client);
  }
  const id = nextKey('/cases/');
  const clinic = DATA['/orgs'].find((o) => o.id === Number(b.clinic_id));
  const code = nextCode('C', b.settings?.country || clinic?.country || 'US');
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
  const code = nextCode('Y', dd.donor.country || 'US');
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

// ───────── 捐献者档案、对接人 ─────────
const coordPerm = (kind) => (kind === 'sperm' ? 'donor.sperm' : 'donor.egg');
const userName = (id) => DATA['/users'].find((u) => u.id === id)?.display_name || null;
function coordinators(kind) {
  return DATA['/users'].filter((u) => u.active && u.portals.includes('donor') && (u.role === 'admin' || (u.permissions || []).includes(coordPerm(kind))))
    .map((u) => ({ id: u.id, display_name: u.display_name, role: u.role, active_donors: DATA['/donors'].filter((r) => r.owner_id === u.id && r.kind === kind && !['Disqualified', 'Retired'].includes(r.status)).length }));
}
function checkOwnerDemo(ownerId, kind) {
  if (!ownerId) return null;
  if (!coordinators(kind).some((u) => u.id === Number(ownerId))) throw new DemoError(`这位员工没有开"${kind === 'sperm' ? '对接捐精者' : '对接捐卵者'}"权限`, null, 400);
  return Number(ownerId);
}
function cleanProfileDemo(p = {}, kind) {
  const out = {};
  for (const f of PROFILE_FIELDS) {
    if (f.kind && f.kind !== kind) continue;
    let v = p[f.k];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    if (f.type === 'number') { v = Number(v); if (!Number.isFinite(v)) continue; } else v = String(v).trim();
    out[f.k] = v;
  }
  return out;
}
function patchDonorProfile(id, b) {
  need('donor.edit');
  const det = DATA[`/donors/${id}`];
  const x = det.donor;
  if (b.profile) {
    const keep = Object.fromEntries(Object.entries(x.profile).filter(([k]) => !PROFILE_FIELDS.some((f) => f.k === k)));
    x.profile = { ...keep, ...cleanProfileDemo(b.profile, x.kind) };
  }
  if (b.region !== undefined) x.region = String(b.region).trim();
  if (b.fee !== undefined) x.fee_cents = b.fee === '' ? null : Math.round(Number(b.fee) * 100);
  if (b.owner_id !== undefined) { x.owner_id = checkOwnerDemo(b.owner_id, x.kind); det.owner = x.owner_id ? { id: x.owner_id, display_name: userName(x.owner_id) } : null; }
  for (const r of [...DATA['/donors'], ...DATA['/funnel']]) if (r.id === x.id) Object.assign(r, { profile: x.profile, region: x.region, fee_cents: x.fee_cents, owner_id: x.owner_id, owner_name: userName(x.owner_id) });
  return x;
}

// ───────── 新线索（捐献者） ─────────
function createDonor(b) {
  const country = countryCode(b.country) || 'US';
  const split = b.legal_name && !b.first_name ? splitNameEn(b.legal_name) : null;
  const { identity, error } = normalizeIdentity({ ...b, ...(split && { first_name: split.first, last_name: split.last }) }, country);
  if (error) throw new DemoError(error, null, 400);
  const id = nextKey('/donors/');
  const code = nextCode('D', country);
  const steps = buildSteps('donor_onboarding', {});
  const ownerId = checkOwnerDemo(b.owner_id, b.kind);
  const donor = { id, code, kind: b.kind, status: 'Lead', listed: false, profile: cleanProfileDemo(b.profile, b.kind), proven: false, owner_id: ownerId, cycles_done: 0, country, language: LANGUAGES[b.language] ? b.language : 'en',
    region: b.region || identity.addr?.state || '', fee_cents: null, funnel_stage: 'lead', created_at: nowIso() };
  DATA[`/donors/${id}`] = { donor, identity, owner: ownerId ? { id: ownerId, display_name: userName(ownerId) } : null, steps, progress: progressOf(steps), cycles: [], docs: [], comms: [] };
  const row = { id, code, kind: b.kind, status: 'Lead', funnel_stage: 'lead', listed: false, profile: donor.profile, proven: false, cycles_done: 0,
    region: donor.region, fee_cents: null, legal_name: identity.legal_name, active_cycle: null, next_step: steps[0]?.name, created_at: donor.created_at, owner_id: ownerId, owner_name: userName(ownerId) };
  DATA['/donors'].push(row);
  DATA['/funnel'].unshift({ ...row });
  MAILCTX[`donor_id=${id}`] = { ref: code, patient: `donor ${code}`, docs: [] };
  pushUpdate('donor', code, { from: '', to: 'Lead' }, 'status');
  return { id, code };
}
function patchIdentity(id, b) {
  const d = DATA[`/donors/${id}`];
  if (!d) throw new DemoError('捐献者不存在', null, 404);
  const country = countryCode(b.country) || d.donor.country || 'US';
  const { identity, error } = normalizeIdentity(b, country);
  if (error) throw new DemoError(error, null, 400);
  d.identity = { ...d.identity, ...identity };
  Object.assign(d.donor, { country, language: LANGUAGES[b.language] ? b.language : d.donor.language });
  for (const r of [...DATA['/donors'], ...DATA['/funnel']]) if (r.id === id) r.legal_name = identity.legal_name;
  return { ok: true };
}

// ───────── 登录 / 员工与权限 ─────────
const PW = 'meqilin2026';
const passwords = {}; // 演示：本人通过链接设的新密码
const STAFF_LINKS = new Map(); // token → { id, expires }
function login(b) {
  const name = String(b.username || '').trim().toLowerCase();
  const u = DATA['/users'].find((x) => (x.username === name || (x.email || '').toLowerCase() === name) && x.active);
  const pw = u && (passwords[u.id] || (u.activated_at ? PW : null));
  if (!u || !pw || pw !== b.password) throw new DemoError('用户名或密码不对', null, 401);
  ME = withPerms(u);
  return { ok: true };
}
const PORTALS = ['ivf', 'donor'];
const logStaff = (action, target, detail) => DATA['/staff-log'].unshift({ id: nextId++, action, detail, at: nowIso(), by_name: ME.display_name, target: target.display_name });
function adminOnly() { if (ME.role !== 'admin') throw new DemoError('只有管理员可以操作', null, 403); }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function readNames(b, cur = {}) {
  const first_name = b.first_name !== undefined ? String(b.first_name).trim() : cur.first_name || '';
  const last_name = b.last_name !== undefined ? String(b.last_name).trim() : cur.last_name || '';
  const email = b.email !== undefined ? String(b.email).trim().toLowerCase() : cur.email || '';
  if (!first_name || !last_name) throw new DemoError('姓和名都要填', null, 400);
  if (!EMAIL_RE.test(email)) throw new DemoError('请填正确的邮箱（邀请和重设密码链接发到这里）', null, 400);
  return { first_name, last_name, email, display_name: displayName(first_name, last_name) };
}
function staffInvite(u, email) {
  const t = token();
  const expires = new Date(Date.now() + 3 * 864e5).toISOString();
  for (const [k, v] of STAFF_LINKS) if (v.id === u.id) STAFF_LINKS.delete(k);
  STAFF_LINKS.set(t, { id: u.id, expires });
  Object.assign(u, { invited_at: nowIso(), invite_expires_at: expires, link_pending: true });
  const reset = Boolean(u.activated_at);
  const url = `${location.href.split('#')[0]}#join-${t}`;
  const message = `${u.display_name}您好，请点链接${reset ? '重新设置您的密码' : '设置密码，开通美麒麟员工账号'}（登录名 ${u.username}）：${url}（3 天内有效，只能用一次）`;
  logStaff('update', u, { changed: [reset ? 'reset_link' : 'invite'] });
  return { url, expires_at: expires, reset, days: 3, message, emailed: email && u.email ? { to: u.email, mode: 'outbox', ok: true } : null };
}
function createUser(b) {
  adminOnly();
  const username = String(b.username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,32}$/.test(username)) throw new DemoError('用户名用 2–32 位小写字母、数字、点、横线', null, 400);
  const n = readNames(b);
  if (DATA['/users'].some((u) => u.username === username)) throw new DemoError('用户名已存在', null, 409);
  if (DATA['/users'].some((u) => (u.email || '').toLowerCase() === n.email)) throw new DemoError('这个邮箱已经有员工账号了', null, 409);
  const portals = PORTALS.filter((p) => (b.portals || PORTALS).includes(p));
  if (!portals.length) throw new DemoError('至少开通一个门户', null, 400);
  const u = { id: nextId++, username, ...n, role: b.role, portals, active: true, created_at: nowIso(), last_login: null, activated_at: null,
    permissions: b.role === 'admin' ? [] : (b.permissions || []).filter((k) => PERMISSION_KEYS.includes(k)) };
  DATA['/users'].push(u);
  logStaff('create', u, { role: u.role, permissions: u.permissions, portals });
  return { ...u, invite: staffInvite(u, b.send_email !== false) };
}
function patchUser(id, b) {
  adminOnly();
  const u = DATA['/users'].find((x) => x.id === id);
  if (!u) throw new DemoError('员工不存在', null, 404);
  const self = id === ME.id;
  if (self && ((b.role && b.role !== 'admin') || b.active === false)) throw new DemoError('不能停用自己或取消自己的管理员身份', null, 400);
  const names = ['first_name', 'last_name', 'email'].some((k) => b[k] !== undefined) ? readNames(b, u) : {};
  const next = {
    display_name: names.display_name || u.display_name, first_name: names.first_name ?? u.first_name, last_name: names.last_name ?? u.last_name, email: names.email ?? u.email,
    role: b.role || u.role,
    portals: b.portals !== undefined ? PORTALS.filter((p) => b.portals.includes(p)) : u.portals,
    permissions: b.permissions !== undefined ? [...new Set(b.permissions.filter((k) => PERMISSION_KEYS.includes(k)))] : u.permissions,
    active: b.active !== undefined ? Boolean(b.active) : u.active,
  };
  if (!next.portals.length) throw new DemoError('至少开通一个门户', null, 400);
  if (u.role === 'admin' && (next.role !== 'admin' || !next.active) && !DATA['/users'].some((x) => x.id !== id && x.role === 'admin' && x.active)) {
    throw new DemoError('系统里至少要留一位在用的管理员', null, 400);
  }
  const changed = Object.keys(next).filter((k) => JSON.stringify(next[k] ?? null) !== JSON.stringify(u[k] ?? null));
  const detail = { changed, ...(changed.includes('permissions') ? { from: u.permissions, to: next.permissions } : {}) };
  Object.assign(u, next);
  if (!u.active) { for (const [k, v] of STAFF_LINKS) if (v.id === u.id) STAFF_LINKS.delete(k); u.link_pending = false; }
  logStaff('update', u, detail);
  return { id, ...next };
}
function staffJoin(method, tok, b) {
  const l = STAFF_LINKS.get(tok);
  const u = l && DATA['/users'].find((x) => x.id === l.id && x.active);
  if (!u) throw new DemoError('链接无效，可能已经用过了。请找管理员重新发', null, 404);
  if (new Date(l.expires) < new Date()) throw new DemoError('链接已过期，请找管理员重新发', null, 410);
  if (method === 'GET') return { name: u.display_name, username: u.username, email: u.email, reset: Boolean(u.activated_at) };
  const pw = String(b.password || '');
  if (pw.length < 8 || !/\d/.test(pw) || !/[a-z]/i.test(pw)) throw new DemoError('密码至少 8 位，要有字母和数字', null, 400);
  passwords[u.id] = pw;
  STAFF_LINKS.delete(tok);
  Object.assign(u, { activated_at: u.activated_at || nowIso(), link_pending: false, invite_expires_at: null });
  ME = withPerms(u);
  return { ok: true, portal: u.portals[0] || 'ivf' };
}

// ───────── 客户 ─────────
const CONTACT = ['wechat', 'phone', 'whatsapp', 'email'];
const hide = (row) => Object.fromEntries(CONTACT.filter((k) => k in row).map((k) => [k, row[k] ? '***' : row[k]]));
const hidePeople = (people) => (people || []).map((x) => ({ ...x, ...hide(x), address: x.address ? { masked: true } : null, wecom_external_userid: x.wecom_external_userid ? '***' : null }));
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
    const clean = cleanPerson(x, i, row.country || 'CN');
    let p = x.id ? row.people.find((y) => y.id === Number(x.id)) : null;
    if (x.id && !p) throw new DemoError('成员不属于这个客户', null, 400);
    if (!p) { p = { id: nextId++, wechat: null, phone: null, whatsapp: null, email: null, address: null, wecom_external_userid: null }; row.people.push(p); }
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
// 一个人一天的药合成一条（和后端 wechat.js 一样）
function dueReminders(hours) {
  const until = Date.now() + hours * 3600000;
  const open = DOSES.filter((d) => ['pending', 'failed'].includes(d.reminder_status) && new Date(d.starts_at).getTime() > Date.now() - 12 * 3600000);
  return groupDosesByDay(open).filter((g) => Math.min(...g.doses.map((d) => new Date(d.reminder_at).getTime())) <= until).map((g) => {
    const f = g.doses.slice().sort((a, b) => a.reminder_at.localeCompare(b.reminder_at))[0];
    const p = personById(f.person_id)?.person || { name_zh: '' };
    return { id: f.reminder_id, ids: g.doses.map((d) => d.reminder_id), person_id: f.person_id, day: g.day, send_at: f.reminder_at, status: g.doses.some((d) => d.reminder_status === 'failed') ? 'failed' : 'pending',
      channel: 'manual', text: dayReminderText(g.doses, p), person_name: p.name_zh, wechat: can('client.contact') ? p.wechat : (p.wechat ? '***' : null),
      case_id: f.case_id, case_code: f.case_id ? DATA[`/cases/${f.case_id}`]?.case.code : null };
  }).sort((a, b) => a.send_at.localeCompare(b.send_at));
}
function markReminder(id, status) {
  if (!['sent', 'cancelled'].includes(status)) throw new DemoError('状态不对', null, 400);
  const d0 = DOSES.find((x) => x.reminder_id === id && ['pending', 'failed'].includes(x.reminder_status));
  if (!d0) throw new DemoError('这条提醒已经处理过了', null, 409);
  const group = DOSES.filter((x) => x.person_id === d0.person_id && x.on_date === d0.on_date && ['pending', 'failed'].includes(x.reminder_status));
  for (const d of group) d.reminder_status = status;
  if (status === 'sent' && d0.case_id) {
    const p = personById(d0.person_id)?.person;
    DATA[`/cases/${d0.case_id}`]?.comms.unshift({ id: nextId++, channel: 'wechat', counterparty: 'client', summary_zh: `打针提醒已发（${group.length} 项）：${reminderText(d0, p).split('\n')[0].replace('【美麒麟提醒】', '')}`, occurred_at: nowIso(), by_name: ME.display_name });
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
  else DATA['/orgs'].push({ id: nextId++, code: nextCode(org.kind === 'clinic' ? 'CL' : 'OR', org.country), ...org, created_at: nowIso(), updated_at: nowIso() });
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
// 和这个案例 / 捐献者相关的诊所、机构（对接诊所排第一），写邮件时先列这些
function relatedOrgs(o, d) {
  const seen = new Map();
  const add = (id, role, n) => { if (id && !seen.has(id)) seen.set(id, { role, n }); };
  add(clinicIdOf(d), '对接诊所', 1);
  for (const y of d.cycles || []) { const cd = DATA[`/cycles/${y.id}`]; add(cd?.cycle.clinic_id, '捐献者周期诊所', 2); add(cd?.cycle.bank_org_id, '蛋库', 3); }
  if (d.cycle) { add(DATA[`/cases/${d.cycle.case_id}`]?.case.clinic_id, '客户的诊所', 2); add(d.cycle.bank_org_id, '蛋库', 3); }
  for (const m of d.surrogates || []) add(DATA['/orgs'].find((x) => x.name === m.source)?.id, '代母机构', 4);
  for (const a of d.appts || []) add(a.org_id, '预约地点', 7);
  for (const m of MAIL.filter((x) => belongs(x, o))) add(m.org_id, '有过邮件往来', 8);
  return [...seen.entries()].sort((a, b) => a[1].n - b[1].n).map(([id, r]) => { const org = DATA['/orgs'].find((x) => x.id === id); return org && { ...org, role: r.role }; }).filter(Boolean);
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
    people: peopleOfOwner(o).map((x) => ({ id: x.id, sex: x.sex, name_zh: x.name_zh, name_en: x.name_en, cn_last: x.cn_last, cn_first: x.cn_first, en_first: x.en_first, en_last: x.en_last })),
    patients: Object.fromEntries(peopleOfOwner(o).map((x) => [x.id, `${x.name_en || d.case?.name_en || 'our client'} (ref ${codeOf(d)})`])),
    sender: ME.display_name, mode: 'outbox', ai: false, orgs: relatedOrgs(o, d), direct: directOf(o), share_cases: o.case_id ? null : shareCasesOf(o),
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
  const toKind = ['donor', 'client'].includes(b.to_kind) ? b.to_kind : 'org';
  if (toKind !== 'org' && !ctx.direct[toKind]) throw new DemoError(toKind === 'donor' ? '需要"看捐献者真实身份"权限才能直接给捐献者发邮件' : '需要"看客户联系方式"权限才能直接给客户发邮件', null, 403);
  const org = toKind === 'org' ? DATA['/orgs'].find((x) => x.id === (Number(b.org_id) || ctx.clinic?.id) && x.active !== false)
    : { id: null, name: toKind === 'donor' ? '捐献者本人' : '客户本人', contacts: ctx.direct[toKind] };
  if (!org) throw new DemoError('还没设置对接诊所，请先选诊所或选一家机构', null, 400);
  const allowed = org.contacts.map((c) => String(c.email || '').toLowerCase()).filter(Boolean);
  const to = [...new Set((b.to || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
  if (!to.length) throw new DemoError('请选收件人（有邮箱的）', null, 400);
  const outside = to.filter((e) => !allowed.includes(e));
  if (outside.length) throw new DemoError(toKind === 'org' ? `只能发给 ${org.name} 登记的联系人：${outside.join('、')} 不在联系人里` : `${outside.join('、')} 不在档案里登记的邮箱里`, null, 400);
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
  const msg = { id: nextId++, ...o, to_kind: toKind, org_id: org.id, org_name: org.name, thread_id: b.thread_id || null, direction: 'out', kind: b.kind || 'other',
    ref_token: Math.random().toString(36).slice(2, 12), from_addr: 'care@meiqilin.com', to_addrs: to, cc_addrs: [], subject: b.subject.trim(), body: b.body,
    requested: b.requested || [], status: 'outbox', by_name: ME.display_name, created_at: nowIso(), files: [...attached, ...fresh], person_id: personId, person_name: personName };
  MAIL.push(msg);
  const d = detailOf(o);
  d.comms?.unshift({ id: nextId++, channel: 'email', counterparty: toKind === 'org' ? 'clinic' : toKind, summary_zh: `发邮件给 ${org.name}：${msg.subject}`, occurred_at: nowIso(), by_name: ME.display_name });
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
  const org = DATA['/orgs'].find((x) => x.id === orig.org_id) || { id: null, name: orig.org_name, timezone: 'America/Los_Angeles', contacts: (orig.to_addrs || []).map((e) => ({ email: e, name: orig.org_name })) };
  const contact = org.contacts.find((c) => c.email && orig.to_addrs.includes(c.email.toLowerCase())) || org.contacts[0] || {};
  const reply = simulatedReply(orig, contact, localToday(org.timezone));
  const o = ownerOf(orig);
  const code = codeFor(o);
  const docs = reply.files.map((f) => {
    const doc = { id: nextId++, ...o, person_id: orig.person_id || null, category: 'unfiled', label: f.name, original_name: f.name, status: 'unfiled', sensitive: false, mime: f.mime, step_id: null,
      file_name: `${code}_待归档_${{ donor: '捐献者', client: '客户' }[orig.to_kind] || '诊所'}来件_${f.name}`, uploaded_at: nowIso(), case_code: code, source_org: org.name };
    DOCS.set(doc.id, doc); MAILCTX[ownerStr(o)].docs.unshift(doc); detailOf(o).docs?.unshift(doc); DATA['/documents/unfiled'].unshift(doc);
    return doc;
  });
  const msg = { id: nextId++, ...o, to_kind: orig.to_kind || 'org', org_id: org.id, org_name: org.name, thread_id: orig.thread_id || orig.id, direction: 'in', kind: 'reply', ref_token: null,
    from_addr: `${contact.name || 'Clinic'} <${contact.email || ''}>`, to_addrs: ['care@meiqilin.com'], cc_addrs: [], subject: `Re: ${orig.subject}`, body: reply.body,
    requested: [], status: 'received', by_name: null, created_at: nowIso(), files: docs, person_id: orig.person_id || null, person_name: orig.person_name || null };
  MAIL.push(msg);
  const d = detailOf(o);
  if (d.case) d.mail_count = (d.mail_count || 0) + 1;
  pushUpdate(d.case ? 'ivf' : 'donor', code, { step: `${{ donor: '捐献者', client: '客户' }[orig.to_kind] || '诊所'}回信：${msg.subject}${docs.length ? ` · ${docs.length} 个附件待归档` : ''}` });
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
  if (b.share?.case_id) return { ...doc, shared: shareUpdate({ ...b.share, document_id: doc.id }, 'donor') };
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
      const people = peopleOfOwner(o).map((x) => ({ id: x.id, sex: x.sex, name_zh: x.name_zh, name_en: x.name_en, cn_last: x.cn_last, cn_first: x.cn_first, en_first: x.en_first, en_last: x.en_last, remind: x.remind, remind_lead_min: x.remind_lead_min, has_wechat: Boolean(x.wechat), on_wecom: Boolean(x.wecom_external_userid) }));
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
  if ((m = path.match(/^\/med-doses\/(\d+)\/proof$/))) { need('step.work'); return saveProof(Number(m[1]), body.get('file'), ME.display_name, false); }
  if (path === '/address/validate') return validateAddress(body);
  if ((m = path.match(/^\/people\/(\d+)\/invite$/))) { need('client.edit'); return invite(Number(m[1]), body); }
  return undefined;
}

// ───────── 打针凭证（照片 / 视频）：上传后这一针记为已打，颜色变绿 ─────────
function saveProof(id, file, byName, byClient) {
  const d = DOSES.find((x) => x.id === id);
  if (!d) throw new DemoError('不存在', null, 404);
  if (!file) throw new DemoError('请选文件', null, 400);
  if (!/^(image|video)\//.test(file.type)) throw new DemoError('只能上传照片或视频', null, 400);
  const p = personById(d.person_id)?.person;
  const code = d.case_id ? DATA[`/cases/${d.case_id}`]?.case.code : codeFor(ownerOf(d));
  const doc = { id: nextId++, file_name: `${code}_打针记录_${p ? `${p.name_zh}_` : ''}${d.drug}_${d.on_date}${ext(file.name)}`, original_name: file.name, mime: file.type, at: nowIso(), by_client: byClient,
    category: 'med_proof', status: 'filed', label: `打针记录：${d.drug} ${d.on_date}`, case_id: d.case_id, person_id: d.person_id, uploaded_at: nowIso() };
  d.proofs = [...(d.proofs || []), doc];
  DOCS.set(doc.id, doc);
  detailOf(ownerOf(d))?.docs?.unshift(doc);
  if (d.status === 'planned') Object.assign(d, { status: 'done', done_by_name: byClient ? null : byName, done_by_client_name: byClient ? byName : null });
  if (d.reminder_status === 'pending') d.reminder_status = 'cancelled';
  return { id: doc.id, file_name: doc.file_name };
}

// ───────── 地址验证（演示版只查格式；正式系统配了 Google 地址验证会查地址是否存在） ─────────
function validateAddress(a) {
  const c = checkAddress(a || {}, { required: true });
  return { ok: !c.errors.length, provider: 'local', confirmed: false, errors: c.errors, warnings: [...c.warnings, '演示版只检查格式；正式系统配置 Google 地址验证后会确认地址存在'], addr: c.addr };
}

// ───────── 客户门户：员工发链接 → 客户设密码 → 登录。每个家庭成员一个账号 ─────────
const ACCOUNTS = new Map(); // person_id → { login, password, token, expires, activated_at, last_login_at, active }
let CLIENT = null; // 门户里当前登录的成员 person_id
// 演示：第一位有案例的客户成员已经开通了门户，登录名 demo / 密码 meqilin2026（登录页上有提示）
{ const first = DATA['/clients'].find((c) => c.cases.length && c.people.length);
  if (first) ACCOUNTS.set(first.people[0].id, { login: 'demo', password: 'meqilin2026', active: true, invited_at: nowIso(), activated_at: nowIso(), expires: nowIso() }); }
const token = () => [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
function invite(personId, b) {
  const hit = personById(personId);
  if (!hit) throw new DemoError('成员不存在', null, 404);
  const p = hit.person;
  if (b.email && !p.email) throw new DemoError('这个人没有登记邮箱，请先补上，或复制链接用微信发', null, 400);
  const a = ACCOUNTS.get(personId) || { active: true };
  Object.assign(a, { token: token(), expires: new Date(Date.now() + 7 * 864e5).toISOString(), invited_at: nowIso(), active: true });
  ACCOUNTS.set(personId, a);
  p.portal = portalOf(personId);
  const url = `${location.href.split('#')[0]}#portal-invite-${a.token}`;
  const reset = Boolean(a.activated_at);
  const zh = !p.language || ['zh', 'yue'].includes(p.language);
  const name = zh ? p.name_zh : (p.name_en || p.name_zh);
  const message = zh ? `${name}您好，请点链接${reset ? '重新设置您的客户门户密码' : '开通您的美麒麟客户门户（查看进度、打针日历、上传打针照片和文件）'}：${url}（7 天内有效，只能用一次）`
    : `Hi ${name}, please use this link to ${reset ? 'reset your MeQilin client portal password' : 'set up your MeQilin client portal'}: ${url} (valid 7 days, one use)`;
  return { url, expires_at: a.expires, reset, days: 7, message, emailed: b.email ? { to: p.email, mode: 'outbox', ok: true } : null };
}
const portalOf = (pid) => { const a = ACCOUNTS.get(pid); return a ? { invited_at: a.invited_at, activated_at: a.activated_at || null, last_login_at: a.last_login_at || null, expires: a.expires, active: a.active } : null; };
function portalApi(method, path, body, q = {}) {
  let m;
  const byToken = (t) => [...ACCOUNTS.entries()].find(([, a]) => a.token && a.token === t);
  if ((m = path.match(/^\/portal\/invite\/(.+)$/))) {
    const hit = byToken(decodeURIComponent(m[1]));
    if (!hit) throw new DemoError('链接无效，可能已经用过了。请联系客服重新发送', null, 404);
    const [pid, a] = hit;
    if (new Date(a.expires) < new Date()) throw new DemoError('链接已过期，请联系客服重新发送', null, 410);
    const { person: p, client } = personById(pid);
    if (method === 'GET') return { name: p.name_zh, family: client.name_zh, login: a.login || p.email || (p.phone || '').replace(/\s/g, ''), reset: Boolean(a.activated_at) };
    const login = String(body.login || '').trim().toLowerCase();
    const pw = String(body.password || '');
    if (!/^\S{4,}$/.test(login)) throw new DemoError('登录名用邮箱或手机号', null, 400);
    if (pw.length < 8 || !/\d/.test(pw) || !/[a-z]/i.test(pw)) throw new DemoError('密码至少 8 位，要有字母和数字', null, 400);
    if ([...ACCOUNTS.entries()].some(([id, x]) => id !== pid && x.login === login)) throw new DemoError('这个登录名已经有人用了，换一个', null, 400);
    Object.assign(a, { login, password: pw, token: null, activated_at: a.activated_at || nowIso(), last_login_at: nowIso() });
    p.portal = portalOf(pid); CLIENT = pid; DONOR = null;
    return { ok: true };
  }
  if (path === '/portal/login') {
    const hit = [...ACCOUNTS.entries()].find(([, a]) => a.login === String(body.login || '').trim().toLowerCase() && a.active && a.activated_at);
    if (!hit || hit[1].password !== body.password) throw new DemoError('登录名或密码不对', null, 401);
    hit[1].last_login_at = nowIso(); CLIENT = hit[0]; DONOR = null; personById(hit[0]).person.portal = portalOf(hit[0]);
    return { ok: true };
  }
  if (path === '/portal/logout') { CLIENT = null; return { ok: true }; }
  if (CLIENT && path === '/portal/meetings') {
    const { client } = personById(CLIENT);
    const ids = new Set(client.cases.map((c) => c.id));
    return { meetings: MEETINGS.filter((x) => ids.has(x.case_id) && x.with_whom === 'client' && x.status !== 'cancelled').map((x) => ({ ...x, case_code: DATA[`/cases/${x.case_id}`]?.case.code })),
      requests: INQUIRIES.filter((i) => i.source === 'portal' && i.person_id === CLIENT).slice(0, 10) };
  }
  if (CLIENT && path === '/portal/meeting-request' && method === 'POST') return demoPortalAsk(body, {});
  if (CLIENT && path === '/portal/donors') return libraryList(q.kind === 'sperm' ? 'sperm' : 'egg').map(libRow);
  let dm;
  if (CLIENT && (dm = path.match(/^\/portal\/donors\/([^/]+)(\/(favorite|ask))?$/))) {
    const d = [...libraryList('egg'), ...libraryList('sperm')].find((r) => r.code === decodeURIComponent(dm[1]));
    if (!d) throw new DemoError('这份档案已经下架或不存在', null, 404);
    const set = favsOf(personById(CLIENT).client.id);
    if (dm[3] === 'favorite' && method === 'POST') { if (body?.on === false) set.delete(d.code); else set.add(d.code); return { code: d.code, fav: body?.on !== false }; }
    if (dm[3] === 'ask' && method === 'POST') {
      const r = demoPortalAsk(body, { topic: `想了解${d.kind === 'sperm' ? '捐精者' : '捐卵者'} ${d.code}`, services: [d.kind === 'sperm' ? 'donor_sperm_surrogacy' : 'donor_egg_surrogacy'], about: { donor: d.code, note: String(body?.note || '').trim().slice(0, 1000) || undefined } });
      set.add(d.code);
      return r;
    }
    return libRow(d);
  }
  const who = CLIENT && ACCOUNTS.get(CLIENT)?.active ? personById(CLIENT) : null;
  const account = who && { id: CLIENT, login: ACCOUNTS.get(CLIENT).login, person_id: CLIENT, client_id: who.client.id, name_zh: who.person.name_zh, sex: who.person.sex, family_name: who.client.name_zh, client_code: who.client.code };
  if (path === '/portal/me' && method === 'GET') return { account, recruit_url: RECRUIT_URL };
  if (!account) throw new DemoError('请先登录', null, 401);
  const mine = (d) => d.case_id && who.client.cases.some((c) => c.id === d.case_id) && (!d.person_id || d.person_id === CLIENT);
  if (path === '/portal/home') {
    const UP = new Set(['identity', 'ip_tests', 'payments', 'travel']);
    const cases = who.client.cases.map((c) => DATA[`/cases/${c.id}`]).filter(Boolean).map((d) => {
      const order = [...new Set(d.steps.map((x) => x.stage))];
      const reached = order.indexOf(d.case.current_stage);
      return { id: d.case.id, code: d.case.code, case_type: d.case.case_type, status: d.case.status, current_stage: d.case.current_stage, clinic: d.case.clinic, type_name: d.case.template_name,
        steps: d.steps.filter((x) => !x.mirror).map((x) => {
          const isMine = x.status === 'todo' && (x.role || 'ip') === 'ip' && (!x.person_id || x.person_id === CLIENT) && (reached < 0 || order.indexOf(x.stage) <= reached);
          return { id: x.id, name: x.name, stage: x.stage, status: x.status, person_id: x.person_id || null, due_at: x.due_at, mine: isMine,
            missing: isMine ? (x.missing || []).filter((y) => UP.has(y.cat)).map((y) => y.label) : [] };
        }),
        uploads: (d.docs || []).filter((x) => x.by_client && !x.dose_id).slice(0, 30),
        updates: UPDATES.filter((u) => u.case_id === d.case.id).map((u) => ({ id: u.id, text: u.text, source: u.source, created_at: u.created_at, document_id: u.document_id, file: u.file })) };
    });
    const me = who.person;
    return { account, me: { ...me, notes: undefined }, people: who.client.people.map((x) => ({ id: x.id, sex: x.sex, name_zh: x.name_zh })), cases };
  }
  if (path === '/portal/doses') return { doses: DOSES.filter(mine), today };
  if ((m = path.match(/^\/portal\/doses\/(\d+)\/proof$/))) {
    const d = DOSES.find((x) => x.id === Number(m[1]));
    if (!d || !mine(d)) throw new DemoError('不存在', null, 404);
    return saveProof(d.id, body.get('file'), who.person.name_zh, true);
  }
  if ((m = path.match(/^\/portal\/cases\/(\d+)\/upload$/))) {
    const d = DATA[`/cases/${m[1]}`];
    if (!d || !who.client.cases.some((c) => c.id === d.case.id)) throw new DemoError('不存在', null, 404);
    const f = body.get('file');
    const doc = { id: nextId++, label: body.get('label') || f.name, original_name: f.name, status: 'unfiled', uploaded_at: nowIso(), by_client: true, category: 'unfiled', file_name: `${d.case.code}_待归档_客户上传_${f.name}`, case_id: d.case.id, person_id: CLIENT };
    d.docs.unshift(doc); DOCS.set(doc.id, doc);
    pushUpdate('ivf', d.case.code, { step: `客户 ${who.person.name_zh} 在门户上传了 ${doc.label}，待归档` });
    return doc;
  }
  if (path === '/portal/address/validate') return validateAddress(body);
  if (path === '/portal/me' && method === 'PATCH') {
    const allowed = ['wechat', 'phone', 'whatsapp', 'email', 'address', 'language', 'languages', 'remind', 'remind_lead_min'];
    const { person, error } = normalizePerson(Object.fromEntries(Object.entries(body).filter(([k]) => allowed.includes(k))), { canContact: true, countryHint: 'CN' });
    if (error) throw new DemoError(error, null, 400);
    Object.assign(who.person, person); syncPerson(who.person);
    return { ok: true };
  }
  throw new DemoError('在线演示版不支持这个操作', null, 400);
}

// ───────── 视频通话、客户看到的进展、捐献者门户（在线演示：只存在浏览器内存里） ─────────
const MEETINGS = [];
const UPDATES = []; // { id, case_id, source, text, document_id, file, created_at, by_name, notified }
const DONOR_ACCOUNTS = new Map(); // donor_id → 和 ACCOUNTS 一样的结构
let DONOR = null; // 门户里当前登录的捐献者 donor_id
const donorPortalOf = (id) => { const a = DONOR_ACCOUNTS.get(id); return a ? { invited_at: a.invited_at, activated_at: a.activated_at || null, last_login_at: a.last_login_at || null, expires: a.expires, active: a.active } : null; };
const donorIdOf = (o) => o.donor_id || DATA[`/cycles/${o.donor_cycle_id}`]?.cycle.donor_id || null;
const meetingOwnerOk = (m, o) => (o.case_id ? m.case_id === o.case_id : o.donor_cycle_id ? m.donor_cycle_id === o.donor_cycle_id
  : m.donor_id === o.donor_id || cyclesOfDonor(o.donor_id).includes(m.donor_cycle_id));
function directOf(o) {
  const out = { donor: null, client: null };
  if (can('donor.identity')) {
    const id = donorIdOf(o);
    const x = id && DATA[`/donors/${id}`]?.identity;
    out.donor = x?.email ? [{ key: 'donor', name: x.first_name || x.legal_name, full_name: x.legal_name, email: x.email, languages: DATA[`/donors/${id}`].donor.languages || [DATA[`/donors/${id}`].donor.language || 'en'] }] : [];
  }
  if (can('client.contact')) out.client = o.case_id ? casePeople(o.case_id).filter((p) => p.email).map((p) => ({ key: `person:${p.id}`, person_id: p.id, name: p.name_zh, name_en: p.name_en, email: p.email, languages: p.languages || [p.language].filter(Boolean) })) : [];
  return out;
}
function shareCasesOf(o) {
  if (o.case_id) return [];
  const ids = o.donor_cycle_id ? [o.donor_cycle_id] : cyclesOfDonor(o.donor_id);
  return [...new Set(ids.map((y) => DATA[`/cycles/${y}`]?.cycle.case_id).filter(Boolean))].map((cid) => DATA[`/cases/${cid}`]?.case).filter(Boolean).map((c) => ({ id: c.id, code: c.code, name_zh: c.name_zh }));
}
function shareUpdate(b, source = 'staff') {
  const d = DATA[`/cases/${b.case_id}`];
  if (!d) throw new DemoError('客户案例不存在', null, 404);
  const text = String(b.text || '').trim();
  if (!text) throw new DemoError('写一句给客户看的话', null, 400);
  const doc = b.document_id && b.attach ? DOCS.get(Number(b.document_id)) : null;
  if (doc?.sensitive && !can('doc.sensitive')) throw new DemoError('敏感文件需要"打开敏感文件"权限才能给客户看', null, 403);
  const notified = b.notify ? casePeople(d.case.id).filter((p) => p.email).map((p) => p.name_zh) : [];
  const row = { id: nextId++, case_id: d.case.id, source, text, document_id: doc?.id || null, file: doc?.file_name || null, created_at: nowIso(), by_name: ME.display_name, notified };
  UPDATES.unshift(row);
  d.comms?.unshift({ id: nextId++, channel: notified.length ? 'email' : 'portal', counterparty: 'client', summary_zh: `同步给客户：${text}`, occurred_at: nowIso(), by_name: ME.display_name });
  pushUpdate('ivf', d.case.code, { step: `同步给客户：${text}` });
  return row;
}
function addMeetingEvent(m) {
  const o = ownerOf(m);
  const ref = codeOf(detailOf(o));
  DATA['/calendar'].events.push({ id: `call-${m.id}`, at: m.starts_at, timezone: m.timezone, color: 'call', ref, title: m.topic, join_url: m.join_url, call_status: m.status, ...o });
}
async function extraApi(method, path, q, body) {
  let m;
  if (path === '/meetings' && method === 'GET') {
    const o = ownerOf(q);
    return { meetings: MEETINGS.filter((x) => meetingOwnerOk(x, o)).sort((a, b) => b.starts_at.localeCompare(a.starts_at))
      .map((x) => ({ ...x, transcript: undefined, chat: undefined, transcript_len: x.transcript?.length || 0, chat_len: x.chat?.length || 0 })), zoom: false, ai: false };
  }
  if (path === '/meetings' && method === 'POST') {
    need('step.work');
    const o = ownerOf(body);
    if (!String(body.topic || '').trim()) throw new DemoError('写一下主题', null, 400);
    if (!body.join_url || !/^https:\/\//.test(body.join_url)) throw new DemoError('演示版没接 Zoom，请贴会议链接（https 开头）', null, 400);
    const row = { id: nextId++, ...o, topic: body.topic.trim(), with_whom: body.with_whom || 'client', starts_at: body.starts_at, duration_min: Number(body.duration_min) || 30, timezone: body.timezone,
      provider: 'manual', join_url: body.join_url, passcode: body.passcode || null, status: 'scheduled', by_name: ME.display_name, created_at: nowIso() };
    MEETINGS.push(row); addMeetingEvent(row);
    if (row.case_id && row.with_whom === 'client') markScheduled(row.case_id, row);
    return row;
  }
  if ((m = path.match(/^\/meetings\/(\d+)(\/invite|\/transcript|\/recording)?$/))) {
    const x = MEETINGS.find((y) => y.id === Number(m[1]));
    if (!x) throw new DemoError('不存在', null, 404);
    if (!m[2] && method === 'GET') return x;
    if (!m[2] && method === 'PATCH') { x.status = body.status === 'cancelled' ? 'cancelled' : x.status; DATA['/calendar'].events = DATA['/calendar'].events.filter((e) => e.id !== `call-${x.id}`); return x; }
    if (m[2] === '/invite') {
      need('mail.send');
      const d = directOf(ownerOf(x));
      const to = [...(x.with_whom === 'donor' ? d.donor || [] : d.client || [])];
      if (!to.length) throw new DemoError('对方没有登记邮箱', null, 400);
      return { sent: to.map((t) => t.email), mode: 'outbox' };
    }
    if (m[2] === '/recording') {
      need('step.work');
      const f = body.get('file');
      if (!f || !f.size) throw new DemoError('请选录像文件', null, 400);
      const o = ownerOf(x);
      const d = detailOf(o);
      // 和捐献者本人的视频：算进"视频面试 · 面试录像"
      const iv = x.with_whom === 'donor' && !o.case_id ? (d.steps || []).find((st) => st.key === 'interview' && st.status === 'todo') : null;
      const form = new FormData(); form.append('file', f);
      if (iv) { form.append('step_id', iv.id); form.append('label', '面试录像'); } else {
        for (const k of ['case_id', 'donor_id', 'donor_cycle_id']) if (o[k]) form.append(k, o[k]);
        form.append('category', o.case_id ? 'comms' : 'video'); form.append('label', `视频通话录像_${x.topic}`);
      }
      const doc = upload(form);
      Object.assign(doc, { mime: f.type || 'video/mp4', original_name: f.name });
      DOCS.set(doc.id, doc);
      Object.assign(x, { recording_doc_id: doc.id, status: x.status === 'scheduled' ? 'recorded' : x.status });
      d.comms?.unshift({ id: nextId++, channel: 'meeting', counterparty: x.with_whom, summary_zh: `视频通话「${x.topic}」的录像已保存（${(f.size / 1048576).toFixed(1)} MB）`, occurred_at: nowIso(), by_name: ME.display_name });
      return { ...x, recording: { id: doc.id, file_name: doc.file_name } };
    }
    if (m[2] === '/transcript') {
      need('step.work');
      const f = body.get('file');
      const raw = f && f.size ? await f.text() : String(body.get('text') || '');
      if (!raw.trim()) throw new DemoError('上传 .vtt / .txt 文件，或粘贴文字', null, 400);
      const o = ownerOf(x);
      const code = codeOf(detailOf(o));
      const doc = { id: nextId++, ...o, category: o.case_id ? 'comms' : 'video', label: `视频通话文字记录_${x.topic}`, original_name: `${x.topic}.txt`, status: 'filed', sensitive: false, mime: 'text/plain',
        file_name: `${code}_${o.case_id ? '沟通记录' : '视频'}_视频通话文字记录_${clean(x.topic)}_${today}.txt`, uploaded_at: nowIso() };
      DOCS.set(doc.id, doc); detailOf(o).docs?.unshift(doc);
      Object.assign(x, { transcript: vttToText(raw), chat: String(body.get('chat') || '') || null, status: 'transcribed', transcript_doc_id: doc.id, recording_url: body.get('recording_url') || x.recording_url || null });
      detailOf(o).comms?.unshift({ id: nextId++, channel: 'meeting', counterparty: x.with_whom, summary_zh: `视频通话「${x.topic}」文字记录已存档`, occurred_at: nowIso(), by_name: ME.display_name });
      const ev = DATA['/calendar'].events.find((e) => e.id === `call-${x.id}`); if (ev) ev.call_status = 'transcribed';
      return x;
    }
  }
  if ((m = path.match(/^\/cases\/(\d+)\/updates$/))) {
    if (method === 'GET') return UPDATES.filter((u) => u.case_id === Number(m[1]));
    need('step.work');
    return shareUpdate({ ...body, case_id: Number(m[1]) });
  }
  if ((m = path.match(/^\/documents\/(\d+)\/share$/))) { need('step.work'); return shareUpdate({ ...body, document_id: Number(m[1]), attach: body.attach !== false }); }
  if ((m = path.match(/^\/donors\/(\d+)\/invite$/))) {
    need('donor.identity');
    const id = Number(m[1]);
    const d = DATA[`/donors/${id}`];
    if (!d?.identity) throw new DemoError('捐献者不存在', null, 404);
    if (body.email && !d.identity.email) throw new DemoError('这位捐献者没有登记邮箱', null, 400);
    const a = DONOR_ACCOUNTS.get(id) || { active: true };
    Object.assign(a, { token: token(), expires: new Date(Date.now() + 7 * 864e5).toISOString(), invited_at: nowIso(), active: true });
    DONOR_ACCOUNTS.set(id, a);
    d.portal = donorPortalOf(id);
    const url = `${location.href.split('#')[0]}#portal-invite-${a.token}`;
    const reset = Boolean(a.activated_at);
    const name = d.identity.first_name || d.identity.legal_name;
    const es = (d.donor.languages?.[0] || d.donor.language) === 'es';
    const message = es ? `Hola ${name}, use este enlace para ${reset ? 'restablecer su contraseña' : 'activar su Portal de donantes'} (agenda, medicamentos, documentos): ${url} (válido 7 días, un solo uso)`
      : `Hi ${name}, please use this link to ${reset ? 'reset your Donor Portal password' : 'activate your Donor Portal'} (schedule, medications, documents): ${url} (valid 7 days, one use)`;
    return { url, expires_at: a.expires, reset, days: 7, message, emailed: body.email ? { to: d.identity.email, mode: 'outbox', ok: true } : null };
  }
  if ((m = path.match(/^\/donors\/(\d+)\/portal$/))) {
    need('donor.identity');
    const a = DONOR_ACCOUNTS.get(Number(m[1]));
    if (!a) throw new DemoError('还没开通门户', null, 404);
    a.active = Boolean(body.active);
    DATA[`/donors/${m[1]}`].portal = donorPortalOf(Number(m[1]));
    return { ok: true };
  }
  return undefined;
}

// 捐献者在门户里能看的：不含客户信息、内部备注、补偿以外的财务
const DONOR_UPLOADS = ['照片', '身份证件', '体检报告', '病历', '旅行证件', 'Photo', 'ID'];
function donorPortalApi(method, path, body) {
  let m;
  if ((m = path.match(/^\/portal\/invite\/(.+)$/))) {
    const hit = [...DONOR_ACCOUNTS.entries()].find(([, a]) => a.token && a.token === decodeURIComponent(m[1]));
    if (!hit) return undefined;
    const [id, a] = hit;
    if (new Date(a.expires) < new Date()) throw new DemoError('This link has expired. Please ask your coordinator for a new one.', null, 410);
    const d = DATA[`/donors/${id}`];
    if (method === 'GET') return { kind: 'donor', name: d.identity.first_name || d.identity.legal_name, donor_code: d.donor.code, login: a.login || d.identity.email || '', reset: Boolean(a.activated_at) };
    const login = String(body.login || '').trim().toLowerCase();
    const pw = String(body.password || '');
    if (!/^\S{4,}$/.test(login)) throw new DemoError('Use your email or phone as login', null, 400);
    if (pw.length < 8 || !/\d/.test(pw) || !/[a-z]/i.test(pw)) throw new DemoError('Password needs 8+ characters with letters and numbers', null, 400);
    Object.assign(a, { login, password: pw, token: null, activated_at: a.activated_at || nowIso(), last_login_at: nowIso() });
    d.portal = donorPortalOf(id); DONOR = id; CLIENT = null;
    return { ok: true };
  }
  if (path === '/portal/login') {
    const hit = [...DONOR_ACCOUNTS.entries()].find(([, a]) => a.login === String(body.login || '').trim().toLowerCase() && a.active && a.activated_at);
    if (!hit || hit[1].password !== body.password) return undefined;
    hit[1].last_login_at = nowIso(); DONOR = hit[0]; CLIENT = null;
    return { ok: true };
  }
  if (path === '/portal/logout') { DONOR = null; return undefined; }
  if (!DONOR || !DONOR_ACCOUNTS.get(DONOR)?.active) return undefined;
  const d = DATA[`/donors/${DONOR}`];
  const x = d.identity;
  const account = { id: DONOR, kind: 'donor', login: DONOR_ACCOUNTS.get(DONOR).login, donor_id: DONOR, donor_code: d.donor.code, donor_kind: d.donor.kind, name_zh: x.legal_name, client_code: d.donor.code };
  if (path === '/portal/me' && method === 'GET') return { account: { ...account, from_recruit: Boolean(d.donor.recruit_application_id) }, recruit_url: RECRUIT_URL };
  const cycles = d.cycles.map((y) => DATA[`/cycles/${y.id}`]).filter(Boolean);
  const owns = (r) => r.donor_id === DONOR || cycles.some((y) => y.cycle.id === r.donor_cycle_id);
  if (path === '/portal/home') {
    const pick = (s, cycleId) => {
      const mine = s.status === 'todo' && (s.role || 'donor') === 'donor';
      return { id: s.id, key: s.key, name: s.name, stage: s.stage, status: s.status, due_at: s.due_at, donor_cycle_id: cycleId, mine: mine && (s.missing || []).length > 0,
        missing: mine ? (s.missing || []).filter((y) => DONOR_UPLOADS.some((k) => y.label.includes(k)) || y.cat === 'compensation').map((y) => y.label) : [] };
    };
    return { account, donor: { ...d.donor, ...x, languages: d.donor.languages || [d.donor.language || 'en'] },
      cycles: cycles.map((y) => ({ id: y.cycle.id, code: y.cycle.code, kind: y.cycle.kind, status: y.cycle.status, key_dates: y.cycle.key_dates, clinic: y.cycle.clinic })),
      steps: [...d.steps.filter((s) => !s.mirror && !/payment|finance/.test(s.stage)).map((s) => pick(s, null)), ...cycles.flatMap((y) => y.steps.filter((s) => !s.mirror && !/payment|finance/.test(s.stage)).map((s) => pick(s, y.cycle.id)))],
      appts: cycles.flatMap((y) => (y.appts || []).map((a) => ({ id: a.id, kind: a.kind, title: a.title, starts_at: a.starts_at, timezone: a.timezone, place: a.place }))),
      meetings: MEETINGS.filter((mm) => owns(mm) && mm.status !== 'cancelled').map((mm) => ({ id: mm.id, topic: mm.topic, starts_at: mm.starts_at, duration_min: mm.duration_min, timezone: mm.timezone, join_url: mm.join_url, passcode: mm.passcode, status: mm.status })),
      uploads: (d.docs || []).filter((y) => y.by_client).slice(0, 30) };
  }
  if (path === '/portal/doses') return { doses: DOSES.filter(owns), today };
  if ((m = path.match(/^\/portal\/doses\/(\d+)\/proof$/))) {
    const dose = DOSES.find((y) => y.id === Number(m[1]));
    if (!dose || !owns(dose)) throw new DemoError('Not found', null, 404);
    return saveProof(dose.id, body.get('file'), x.legal_name, true);
  }
  if (path === '/portal/donor/upload') {
    const f = body.get('file');
    const doc = { id: nextId++, donor_id: DONOR, label: body.get('label') || f.name, original_name: f.name, status: 'unfiled', uploaded_at: nowIso(), by_client: true, category: 'unfiled', file_name: `${d.donor.code}_待归档_捐献者上传_${f.name}` };
    d.docs.unshift(doc); DOCS.set(doc.id, doc); DATA['/documents/unfiled'].unshift(doc);
    pushUpdate('donor', d.donor.code, { step: `捐献者在门户上传了 ${doc.label}，待归档` });
    return doc;
  }
  if (path === '/portal/me' && method === 'PATCH') {
    const { identity, error } = normalizeIdentity({ ...x, ...Object.fromEntries(['phone', 'whatsapp', 'email'].filter((k) => k in body).map((k) => [k, body[k]])), addr: body.addr || x.addr }, body.addr?.country || d.donor.country || 'US');
    if (error) throw new DemoError(error, null, 400);
    Object.assign(x, identity);
    if ('language' in body || 'languages' in body) Object.assign(d.donor, langPair(body, d.donor.language));
    return { ok: true };
  }
  if (path === '/portal/address/validate') return undefined;
  throw new DemoError('Not available in the online demo', null, 400);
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

// ───────── 客户网站的咨询、约会议（和后端 src/routes/inquiries.js 一样的规则） ─────────
const INQUIRIES = DATA['/inquiries']?.inquiries || [];
const newRef = () => `Q-${Math.random().toString(16).slice(2, 8).toUpperCase().padEnd(6, '0')}`;
function addInquiry(x) {
  const row = { id: nextId++, ref: newRef(), status: 'new', staff_note: null, meeting_id: null, meeting_at: null, created_at: nowIso(), updated_at: nowIso(),
    client_id: null, case_id: null, person_id: null, client_code: null, case_code: null, languages: [], services: [], about: {}, ...x };
  INQUIRIES.unshift(row);
  return row;
}
// 客户门户的捐卵者库：收藏按家庭（client）记，员工目录里能看到谁收藏了
const FAVS = new Map();
for (const r of DATA['/catalog']) for (const code of r.favorited_by || []) {
  const cl = DATA['/clients'].find((c) => c.code === code);
  if (cl) { if (!FAVS.has(cl.id)) FAVS.set(cl.id, new Set()); FAVS.get(cl.id).add(r.code); }
}
const favsOf = (clientId) => { if (!FAVS.has(clientId)) FAVS.set(clientId, new Set()); return FAVS.get(clientId); };
const libraryList = (kind = 'egg') => DATA['/catalog'].filter((r) => DATA[`/donors/${r.id}`]?.donor.status === 'Candidate' && r.kind === kind)
  .sort((a, b) => Number(b.proven) - Number(a.proven) || a.code.localeCompare(b.code));
const libRow = (r) => ({ ...libraryDonor(r), fav: favsOf(personById(CLIENT).client.id).has(r.code) });
const favoritedBy = (code) => [...FAVS].filter(([, set]) => set.has(code)).map(([cid]) => DATA['/clients'].find((c) => c.id === cid)?.code).filter(Boolean);
const ASK_ZH = { meeting_method: '请选会议方式', meeting_time: '请选一个顾问的时间，或者自己提时间 / 勾"什么时候都行"', slot_taken: '这个时间刚被约走了，请换一个' };
function demoPortalAsk(body, { topic, services, about = {} }) {
  const { meeting, slot_at: slotAt, error } = readAsk(body || {});
  if (error) throw new DemoError(ASK_ZH[error] || error, null, error === 'slot_taken' ? 409 : 400);
  meeting.topic = meeting.topic || topic;
  if (!meeting.topic) throw new DemoError('写一下想聊什么', null, 400);
  if (slotAt && !freeSlots().includes(slotAt)) throw new DemoError(ASK_ZH.slot_taken, null, 409);
  const { person: p, client } = personById(CLIENT);
  const c = client.cases.filter((x) => !['Closed', 'Withdrawn'].includes(x.status)).at(-1);
  const r = addInquiry({ source: 'portal', client_id: client.id, client_code: client.code, case_id: c?.id || null, case_code: c?.code || null, person_id: CLIENT,
    name_zh: p.name_zh, en_first: p.en_first, en_last: p.en_last, email: p.email, phone: p.phone, wechat: p.wechat, languages: p.languages || [],
    services: services || (c ? [c.case_type] : ['consult']), about, meeting, slot_at: slotAt });
  pushUpdate('ivf', r.ref, { step: `客户 ${client.code} 在门户${about.donor ? `请顾问介绍捐卵者 ${about.donor}` : '约会议'}${slotAt ? '，选好了时间' : ''}` });
  return { id: r.id, ref: r.ref, status: r.status, slot_at: slotAt };
}
// 演示：顾问的时间按北京时间周一到周六 7–23 点、每段 30 分钟（正式环境在 .env 里配 CONSULT_*）
const CONSULT = { tz: 'Asia/Shanghai', hours: '7-23', weekdays: '1-6', step: 30, days: 14, leadHours: 12 };
const freeSlots = (exceptId = 0) => openSlots(CONSULT, [
  ...MEETINGS.filter((x) => x.status === 'scheduled' && x.with_whom === 'client').map((x) => ({ start: x.starts_at, minutes: x.duration_min })),
  ...INQUIRIES.filter((i) => i.id !== exceptId && i.slot_at && !i.meeting_id && ['new', 'contacted', 'converted'].includes(i.status)).map((i) => ({ start: i.slot_at, minutes: CONSULT.step })),
]);
const hex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
function publicInquiry(b) {
  if (String(b.website || '').trim()) return { ok: true, ref: newRef() };
  const { inquiry, error } = readInquiry(b);
  if (error) throw new DemoError(error, null, 400);
  if (inquiry.slot_at && !freeSlots().includes(inquiry.slot_at)) throw new DemoError('slot_taken', null, 409);
  const token = hex(16);
  const r = addInquiry({ ...inquiry, source: 'site', _token: token });
  pushUpdate('ivf', r.ref, { step: `客户网站来了新咨询（${inquiry.name_zh || `${inquiry.en_first} ${inquiry.en_last}`}），${inquiry.slot_at ? '选好了会议时间' : '想约会议'}` });
  if (inquiry.email) toast('演示：正式环境会给访客发一封确认邮件，里面有状态链接');
  return { ok: true, ref: r.ref, token, slot_at: inquiry.slot_at };
}
const canChange = (i) => ['new', 'contacted', 'converted'].includes(i.status) && !i.meeting_id;
function statusView(i) {
  const m = i.meeting_id && MEETINGS.find((x) => x.id === i.meeting_id && x.status === 'scheduled');
  return { ref: i.ref, status: i.status, lang: i.lang, services: i.services, created_at: i.created_at, slot_at: i.slot_at, meeting: i.meeting,
    cancelled: i.status === 'closed' && Boolean(i.cancelled_by_visitor), can_change: canChange(i),
    scheduled: m ? { starts_at: m.starts_at, duration_min: m.duration_min, timezone: m.timezone, join_url: m.join_url, passcode: m.passcode } : null };
}
function publicApi(method, path, body) {
  let m;
  if (path === '/public/inquiries' && method === 'POST') return publicInquiry(body);
  if (path === '/public/slots') return { slots: freeSlots(), tz: CONSULT.tz, step: CONSULT.step };
  if (path === '/public/site') {
    const seen = new Set();
    return { clinics: DATA['/orgs'].filter((o) => o.kind === 'clinic' && o.city).map((o) => ({ city: o.city, country: o.country })).filter((c) => !seen.has(c.city) && seen.add(c.city)), consult: CONSULT,
      donors: libraryList('egg').length, sperm_donors: libraryList('sperm').length };
  }
  if ((m = path.match(/^\/public\/inquiries\/s\/([0-9a-f]{32})(\/(reschedule|cancel))?$/))) {
    const i = INQUIRIES.find((x) => x._token === m[1]);
    if (!i) throw new DemoError('not_found', null, 404);
    if (!m[3]) return statusView(i);
    if (!canChange(i)) throw new DemoError('locked', null, 409);
    if (m[3] === 'reschedule') {
      const at = new Date(body.slot_at || '');
      if (Number.isNaN(at.getTime()) || !freeSlots(i.id).includes(at.toISOString())) throw new DemoError('slot_taken', null, 409);
      i.slot_at = at.toISOString();
    } else Object.assign(i, { status: 'closed', cancelled_by_visitor: true, slot_at: null, staff_note: [i.staff_note, '访客在状态页自己取消了'].filter(Boolean).join('\n') });
    i.updated_at = nowIso();
    return statusView(i);
  }
  return undefined;
}
function inquiriesApi(method, path, body) {
  let m;
  const mask = ({ _token, ...r }) => (can('client.contact') ? r : { ...r, email: r.email && '***', phone: r.phone && '***', wechat: r.wechat && '***', whatsapp: r.whatsapp && '***' });
  if (path === '/inquiries/count') return { new: INQUIRIES.filter((i) => i.status === 'new').length };
  if (path === '/inquiries' && method === 'GET') {
    const counts = {};
    for (const i of INQUIRIES) counts[i.status] = (counts[i.status] || 0) + 1;
    return { inquiries: [...INQUIRIES].sort((a, b) => (b.status === 'new') - (a.status === 'new') || b.created_at.localeCompare(a.created_at)).map(mask), counts };
  }
  if (!(m = path.match(/^\/inquiries\/(\d+)(\/convert)?$/))) return undefined;
  const i = INQUIRIES.find((x) => x.id === Number(m[1]));
  if (!i) throw new DemoError('不存在', null, 404);
  if (!m[2] && method === 'PATCH') {
    if (!can('client.edit') && !can('step.work')) throw new DemoError('没有这项权限，请找管理员开通', null, 403);
    if (body.status !== undefined) { if (!INQUIRY_STATUS[body.status] || body.status === 'converted') throw new DemoError('状态不对', null, 400); i.status = body.status; }
    if (body.staff_note !== undefined) i.staff_note = String(body.staff_note).trim() || null;
    i.handled_by_name = ME.display_name; i.updated_at = nowIso();
    return { id: i.id, status: i.status };
  }
  if (m[2] && method === 'POST') {
    need('client.edit');
    if (i.case_id) throw new DemoError('已经有案例了', null, 409);
    const guess = caseFromServices(i.services);
    const caseType = CASE_SERVICE_KEYS.includes(body.case_type) ? body.case_type : guess?.case_type;
    const settings = guess && guess.case_type === caseType ? guess.settings : {};
    if (!caseType) throw new DemoError('请选案例类型', null, 400);
    const c = createCase({ case_type: caseType, settings, source: '官网咨询', country: i.country || 'CN', language: i.languages[0] || 'zh', client_id: i.client_id || undefined,
      people: [{ name_zh: i.name_zh || `${i.en_first} ${i.en_last}`, sex: i.sex, en_first: i.en_first, en_last: i.en_last, email: i.email, phone: i.phone, wechat: i.wechat, whatsapp: i.whatsapp }] });
    const detail = DATA[`/cases/${c.id}`];
    Object.assign(i, { case_id: c.id, case_code: c.code, client_id: detail.case.client_id, client_code: detail.case.client_code, status: i.status === 'scheduled' ? 'scheduled' : 'converted', handled_by_name: ME.display_name });
    // 访客选了顾问时段：顺手排上会议（演示没接 Zoom，会议链接之后在"视频通话"里补）
    let meetingId = null;
    if (body.schedule && i.slot_at && new Date(i.slot_at) > new Date()) {
      const row = { id: nextId++, case_id: c.id, donor_id: null, donor_cycle_id: null, topic: `初次咨询 · ${i.ref}`, with_whom: 'client', starts_at: i.slot_at, duration_min: CONSULT.step,
        timezone: i.meeting?.timezone || 'Asia/Shanghai', provider: 'manual', join_url: null, passcode: null, status: 'scheduled', by_name: ME.display_name, created_at: nowIso() };
      MEETINGS.push(row); addMeetingEvent(row); markScheduled(c.id, row);
      meetingId = row.id;
    }
    return { case_id: c.id, case_code: c.code, client_id: detail.case.client_id, meeting_id: meetingId };
  }
  return undefined;
}
// 案例上排了和客户的会议：这个案例还在等的咨询变"已约会议"
function markScheduled(caseId, meeting) {
  for (const i of INQUIRIES) if (i.case_id === caseId && ['new', 'contacted', 'converted'].includes(i.status) && !i.meeting_id) Object.assign(i, { status: 'scheduled', meeting_id: meeting.id, meeting_at: meeting.starts_at });
}

async function handle(method, url, body) {
  const [path, qs] = url.split('?');
  let m;
  const q = Object.fromEntries(new URLSearchParams(qs || ''));
  if (path.startsWith('/portal/')) { const hit = donorPortalApi(method, path, body); return hit !== undefined ? hit : portalApi(method, path, body, q); }
  if (path.startsWith('/public/')) { const hit = publicApi(method, path, body); if (hit !== undefined) return hit; }
  if (path === '/login') return login(body);
  if ((m = path.match(/^\/staff-invite\/(.+)$/))) return staffJoin(method, decodeURIComponent(m[1]), body);
  if (path === '/me') return { user: ME, portal: portal(), links: { recruit: true } }; // 演示：当作接了招募网站（点了只提示）
  if (!ME) throw new DemoError('请先登录', null, 401);
  const inqHit = inquiriesApi(method, path, body);
  if (inqHit !== undefined) return inqHit;
  const extraHit = await extraApi(method, path, q, body);
  if (extraHit !== undefined) return extraHit;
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
    if (path === '/donor-coordinators') return coordinators(q.kind === 'sperm' ? 'sperm' : 'egg');
    if (path === '/funnel' || path === '/donors') return (path === '/donors' ? filterList(DATA['/donors'], { ...q, owner: undefined }, [(r) => r.code, (r) => r.profile]).filter((r) => !q.owner || (q.owner === 'none' ? !r.owner_id : String(r.owner_id) === q.owner)) : DATA['/funnel']).map((r) => (can('donor.identity') ? r : { ...r, legal_name: null }));
    if ((m = path.match(/^\/donors\/(\d+)$/)) && DATA[path]) return can('donor.identity') ? DATA[path] : { ...DATA[path], identity: null };
    if ((m = path.match(/^\/cases\/(\d+)$/)) && DATA[path] && !can('client.contact')) { const d = DATA[path]; return { ...d, case: { ...d.case, ...hide(d.case), people: hidePeople(d.case.people) } }; }
    if (path === '/dashboard') {
      const db = DATA[`/dashboard@${portal()}`];
      return { ...db, updates: db.updates.slice(0, 15) };
    }
    if (path === '/cases') return filterList(DATA['/cases'], q, [(r) => r.code, (r) => r.client_name]);
    if (path === '/donors') return filterList(DATA['/donors'], q, [(r) => r.code, (r) => r.profile]);
    if (path === '/catalog') return DATA['/catalog'].filter((r) => DATA[`/donors/${r.id}`]?.donor.status === 'Candidate' && (q.kind === 'all' || r.kind === (q.kind === 'sperm' ? 'sperm' : 'egg'))).map((r) => ({ ...r, favorited_by: favoritedBy(r.code) }));
    if (path === '/calendar') {
      const from = new Date(q.from), to = new Date(q.to);
      const inRange = (t) => new Date(t) >= from && new Date(t) < to;
      // 打针的状态、凭证随演示里的操作变
      const events = DATA['/calendar'].events.filter((e) => inRange(e.at)).map((e) => {
        if (e.color !== 'med') return e;
        const d = DOSES.find((x) => `med-${x.id}` === e.id);
        return d ? { ...e, dose_id: d.id, dose_kind: d.kind, drug: d.drug, dose: d.dose, notes: d.notes, dose_status: d.status, starts_at: d.starts_at, at_time: d.at_time,
          person_id: d.person_id, person_name: d.person_name || personById(d.person_id)?.person.name_zh, proof_count: (d.proofs || []).length } : e;
      });
      // 捐献者门户：不出现任何代孕 / 试管案例的东西
      const mine = (e) => portal() !== 'donor' || !e.case_id;
      return { events: events.filter(mine), due: DATA['/calendar'].due.filter((e) => inRange(e.due_at) && mine(e)) };
    }
    if (path === '/admin-board') return DATA['/admin-board'].filter((r) => portal() !== 'donor' || r.kind === 'donor');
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
    if ((m = path.match(/^\/donors\/(\d+)\/identity$/))) { need('donor.identity'); return patchIdentity(Number(m[1]), body); }
    if ((m = path.match(/^\/donors\/(\d+)\/profile$/))) return patchDonorProfile(Number(m[1]), body);
    if ((m = path.match(/^\/people\/(\d+)\/portal$/))) {
      need('client.edit');
      const a = ACCOUNTS.get(Number(m[1]));
      if (!a) throw new DemoError('还没发过邀请', null, 404);
      a.active = Boolean(body.active);
      if (!a.active && CLIENT === Number(m[1])) CLIENT = null;
      personById(Number(m[1])).person.portal = portalOf(Number(m[1]));
      return { ok: true };
    }
    if ((m = path.match(/^\/users\/(\d+)$/))) return patchUser(Number(m[1]), body);
  }
  if (path === '/orgs') { need('clinic.edit'); return saveOrg(null, body); }
  if (path === '/users') return createUser(body);
  if ((m = path.match(/^\/users\/(\d+)\/invite$/))) {
    adminOnly();
    const u = DATA['/users'].find((x) => x.id === Number(m[1]));
    if (!u) throw new DemoError('员工不存在', null, 404);
    if (!u.active) throw new DemoError('账号已停用，先恢复再发链接', null, 400);
    return staffInvite(u, Boolean(body.email));
  }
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
    const d = detailOf(ownerOf(body));
    if (!d) throw new DemoError('不存在', null, 404);
    d.comms = d.comms || [];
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
