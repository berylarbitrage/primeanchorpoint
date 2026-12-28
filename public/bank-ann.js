// ═══ 银行直连交易标注面板 · /banking 与 /accounting 共用 ═══
// 依赖宿主页面提供: annApi(path,opts) 请求助手(banking 风格路径, 如 '/plaid/...')、
// esc()、money()、TOKEN、ROLE、loadTxns()、全局 _TXNS, 以及 annDrawer/annBackdrop/annToast/annLightbox 标记。
// ════════ 🧾 交易标注：复刻后台「银行账单 PDF」的整套 box 标注面板 ════════
// 数据同一张表 (bank_statement_txns, kind='box')，通过 plaid_txn_id 挂到银行直连交易；
// 编辑/照片/删除直接走后台同一批 /api/admin/bank-statements/:id/boxes/* 接口，
// 收支分类分析、发票关联、外部同步等下游功能自动包含这里做的标注。
// 选项常量、payee 编码和小节逻辑与 admin.html 保持一致 — 改动时两边同步。
const API = '/api';
let _TXNS = [];
let _annOpenId = null;            // 当前抽屉里打开的标注 id
const ANN = {};                   // plaid_txn_id → box
let _bsBoxList = [];              // 已加载的标注（与 ANN 同一批对象）
let _bsCompanies = [], _bsPartnerCompanies = [], _bsWarehouses = [], _bsReferrers = [];
let _bsEdRange = { start: '', end: '' }; // 银行直连交易无账单周期限制
// 审核权: admin 角色, 或账号编辑里勾了「可审核银行交易标注」(bank_ann_reviewer=1) 的账号
// (老板日常用的非 admin 号也能核对会计/客服的标注)。第一次用到时查 /api/admin/me。
let _annReviewFlag = null;   // null = 还没查过
function annCanReview() { return (typeof ROLE !== 'undefined' && ROLE === 'admin') || _annReviewFlag === true; }
async function _annEnsureReviewFlag() {
  if (_annReviewFlag != null) return;
  if (typeof ROLE !== 'undefined' && ROLE === 'admin') { _annReviewFlag = true; return; }
  try {
    const me = await annApi('/admin/me');
    _annReviewFlag = !!(me && (me.role === 'admin' || me.bank_ann_reviewer));
  } catch (e) { _annReviewFlag = false; }
}

const BS_EXTRA_COMPANIES = ['Dando Chemicals US LLC', 'BOOKFREIGHT INC', 'Nova Express', '以梦为马 Yimengweima'];
const BS_PAYEE_BANKFEE = '银行费用';
const BS_PAYEE_CLAIM = 'Claim';
const BS_PAYEE_CC = '还 Prime Anchor Point 信用卡';
const BS_PAYEE_CC_BINTIQUE = '还 Bintique 信用卡';
const BS_PAYEE_PAP = 'Prime Anchor Point 转账';
const BS_PAYEE_PAW = 'Prime Anchor Workforce 转账';
const BS_PAYEE_BINTIQUE = 'Bintique 货款';
const BS_PAYEE_DREAMHORSE = '退回以梦为马的 eBay 货款';
const BS_PAYEE_DREAMHORSE_IN = '收到以梦为马的 eBay 货款';
const BS_PAYEE_CASH = '取现金';
const BS_PAYEE_CASH_DEP = '存现金';
const BS_PAYEE_LAWSUIT = '诉讼费';
const BS_PAYEE_LAWYER = '律师费用';
const BS_PAYEE_RETURNED = '退回款 Returned Payment';
// 员工工资退回款 (收入): 发给员工的工资被退回来 (Gusto 退回等), 必须填是哪张 invoice / 哪个账期
const BS_PAYEE_WAGERETURN = '员工工资退回款';
const BS_PAYEE_TEST = '测试转账 Test Transfer'; // 银行验证小额测试转账, 不归任何公司
const BS_PAYEE_NA = '无关';
const BS_PAYEE_PALLET = '__pallet__';
const BS_PALLET_PREFIX = '木板钱:';
const BS_PALLET_CUSTOMERS_IN = ['48', 'All MATERIALS MATTER', 'Cargowill', 'DV Fulfillment LLC', 'Efulfillus', 'GA Golden Archs', 'Jason', 'KC pallet', 'Nexware', 'RYKM LLC', 'SLM GROUP', 'Speed C CHB', 'Tolead', 'Wecharmer', '派速捷', '现金自提神秘人'];
const BS_PALLET_SUPPLIERS_OUT = ['631', 'All MATERIALS MATTER', 'GOFO', 'GOFO-SELF', 'M & S Pallet Solutions'];
// Bintique 弃货: 勾清货账单 (liquidation.bintique.com), 客户 / 供应商跟着账单走; 存成 '弃货:<客户>'
const BS_PAYEE_LIQ = '__liq__';
const BS_LIQ_PREFIX = '弃货:';
const BS_PAYEE_CHECK_DEP = '__checkdep__';
const BS_PAYEE_CHECK_WD = '__checkwd__';
const BS_CHECK_DEP_PREFIX = '存支票:';
const BS_CHECK_WD_PREFIX = '取支票:';
const BS_PAYEE_TRUCK = '__truck__';
const BS_TRUCK_PREFIX = '卡车费:';
const BS_TRUCK_COMPANIES = ['BOOKFREIGHT INC', 'Dando Chemicals US LLC', 'Nova Express'];
const BS_PAYEE_INTERNAL = '__internal__';
const BS_INTERNAL_PREFIX = '内部转账:';
const BS_INTERNAL_COMPANIES = ['Prime Anchor Point LLC', 'Prime Anchor Workforce Inc', 'Surplus Lane Inc', 'Daily Pick LLC'];
const BS_PAYEE_UNLOAD = '__unload__';
const BS_UNLOAD_PREFIX = '卸柜费:';
const BS_PAYEE_RENT = '__rent__';
const BS_RENT_PREFIX = '房租:';
const BS_RENT_COMPANIES = ['Dando Chemicals US LLC'];
const BS_PAYEE_INSUR = '__insurance__';
const BS_INSUR_PREFIX = '保险:';
const BS_INSUR_COMPANIES = ['桃园保险', 'State Farm'];
const BS_PAYEE_FX = '__fx__';
const BS_FX_PREFIX = '换汇:';
const BS_FX_PEOPLE = ['Guiqing Jiang', 'Jiwen Wang', 'Youbao Xia'];
const BS_PAYEE_WHDEP = '__whdep__';
const BS_WHDEP_PREFIX = '仓库押金:';
const BS_PAYEE_REFERRAL = '__referral__';
const BS_REFERRAL_PREFIX = '推荐费:';
const BS_PAYEE_WAGEBONUS = '__wagebonus__';
const BS_WAGEBONUS_PREFIX = '发工资奖励:';
// 帮别人代收 (收入): 钱是替别人收的, 选/填代收的是谁; 存成 '代收:<姓名>'
const BS_PAYEE_COLLECT = '__collect__';
const BS_COLLECT_PREFIX = '代收:';
const BS_COLLECT_PEOPLE = ['Neal Yin'];
// 国内员工工资 (支出): 从名单里选员工; 存成 '国内员工:<姓名>'
// 名单存在服务器 (app_settings.cn_staff, 所有人同一份), 会计/客服/admin 在面板里可以加人、删人;
// 删掉的人不影响已经标注过的交易 (当前值照样显示)
const BS_PAYEE_CNSTAFF = '__cnstaff__';
const BS_CNSTAFF_PREFIX = '国内员工:';
let _bsCnStaff = ['Ni Zhang', 'Siliang Tao'];   // 服务器名单没加载到时的默认值
// 401K (付给 Matrix Trust 之类的退休金托管): 勾是谁的, 可以几个人; 存成 '401K:<姓名>, <姓名>'
// 名单存在服务器 (app_settings.k401_names, 所有人同一份), 加过的名字一直保留, 下次直接勾
const BS_PAYEE_K401 = '__k401__';
const BS_K401_PREFIX = '401K:';
let _bsK401Names = [];
// 借款 / 还款 (两个选项): 可选公司 (也可不选), 再填人名; 存成 '借款:<公司>|<姓名>' / '还款:<公司>|<姓名>'
// 拆开前存的 '借款还款:' 旧值照样认, 下拉里只在当前值是它时才出现
const BS_PAYEE_LOAN = '__loan__';
const BS_BORROW_PREFIX = '借款:';
const BS_PAYEE_REPAY = '__repay__';
const BS_REPAY_PREFIX = '还款:';
const BS_PAYEE_LOAN_OLD = '__loanold__';
const BS_LOAN_PREFIX = '借款还款:';
// 贷款机构 (不是合作公司名单里的), 放在借款 / 还款「公司」下拉最前面
const BS_LENDERS = ['Gusto (Payroll Bridge)'];
const BS_FEE_TYPES = ['服务费 Service Fee', '支票费 Check Fee', '电汇费 Wire Fee', 'ACH 转账费 ACH Fee', '账户维护费 Maintenance Fee', '账户验证费 Account Verify', '透支费 Overdraft Fee', '退票费 NSF/Returned Item', 'ATM 费 ATM Fee', '停付费 Stop Payment', '现金处理费 Cash Handling', '外币兑换费 FX Fee', '纸质对账单费 Paper Statement'];
// 公司收入的「用途」下拉: 可以是卸柜也可以是劳务工资 (下拉直选, 不再用输入建议——
// 输入框里已有文字时 datalist 只显示匹配项, 会让人以为没有别的选项)
const BS_PURPOSE_TYPES = ['劳务工资', '卸柜工资'];
function _bsPurposeOptions(cur) {
  const c = String(cur || '');
  const opts = ['<option value="">用途（选一个）</option>']
    .concat(BS_PURPOSE_TYPES.map(p => `<option value="${esc(p)}"${p === c ? ' selected' : ''}>${esc(p)}</option>`));
  if (c && !BS_PURPOSE_TYPES.includes(c)) opts.push(`<option value="${esc(c)}" selected>${esc(c)}</option>`);
  opts.push('<option value="__other__">其他（手动填写）…</option>');
  return opts.join('');
}
function bsPurposeSelChange(boxId, sel) {
  if (sel.value !== '__other__') { bsUpdateBoxField(boxId, 'purpose', sel.value); return; }
  const box = (_bsBoxList || []).find(b => b.id === boxId);
  const cur = (box && box.purpose) || '';
  const v = prompt('填写用途：', cur);
  if (v == null || !v.trim()) { sel.value = cur; return; }
  const val = v.trim();
  if (![...sel.options].some(o => o.value === val)) {
    const opt = document.createElement('option');
    opt.value = val; opt.textContent = val;
    sel.insertBefore(opt, sel.querySelector('option[value="__other__"]'));
  }
  sel.value = val;
  bsUpdateBoxField(boxId, 'purpose', val);
}
const BS_PAYEE_OFFICE = '办公费用';
const BS_OFFICE_TYPES = ['Claude (Anthropic)', 'ChatGPT (OpenAI)', 'Gusto 工资系统', '软件订阅 Software', '办公用品 Supplies', '网络/电话 Internet & Phone', '域名/服务器 Domain & Hosting', '邮寄快递 Postage', '打印耗材 Printing', '会员/年费 Membership', '差旅 Travel', '交通费用 Transportation', '其他 Other'];
const BS_PAYEE_COMPFEE = '公司相关费用';
const BS_COMPFEE_TYPES = ['税务 Tax', '成立费 Incorporation', '注册代理 Registered Agent', '年报/年审 Annual Report', '执照/许可 License & Permit', '政府罚款 Penalty', '律师费 Legal', '会计/报税 Accounting', '公司保险 Insurance', '其他 Other'];
const BS_PAYEE_MEAL = '餐饮支出';
const BS_MEAL_TYPES = ['员工餐 Staff Meal', '加班餐 Overtime Meal', '招待客户 Client Meal', '差旅餐 Travel Meal', '饮用水/零食 Snacks & Water', '其他 Other'];
const BS_PAYEE_ACCT = '会计费用';
const BS_ACCT_TYPES = ['记账 Bookkeeping', '报税 Tax Filing', '工资单 Payroll', '审计 Audit', '咨询 Consulting', '其他 Other'];
const BS_PERSONAL_CATS = ['换汇 FX', '自己工资 Own Salary', '公司转账 Company Transfer'];
const BS_PAYEE_PEOPLE = ['Niki Zhao', 'Tiexiong Zhou', 'Beryl Zhang', 'Yizhao Cai'];
const BS_PAYEE_EMP = '__emp__';
const BS_EMP_PREFIX = '员工:';

function showToast(msg, type, dur) {
  const t = document.getElementById('annToast');
  t.textContent = msg;
  t.style.background = type === 'error' ? '#dc2626' : '#16a34a';
  t.style.display = 'block';
  clearTimeout(t._tm);
  t._tm = setTimeout(() => { t.style.display = 'none'; }, dur || 2200);
}
function showConfirm(msg) { return Promise.resolve(confirm(msg)); }
function showImgLightbox(url) {
  const b = document.getElementById('annLightbox');
  b.innerHTML = '<img src="' + esc(url) + '">';
  b.style.display = 'flex';
}
function showFileLightbox(url) {
  const b = document.getElementById('annLightbox');
  b.innerHTML = '<iframe src="' + esc(url) + '"></iframe>';
  b.style.display = 'flex';
}

function _bsPayeeDisplay(payee) {
  if (!payee) return '';
  const p = String(payee);
  if (p.indexOf('员工:') === 0) {
    const rest = p.slice(3); const i = rest.indexOf('|');
    const co = i < 0 ? '' : rest.slice(0, i); const nm = i < 0 ? rest : rest.slice(i + 1);
    return '👷 ' + [co, nm].filter(Boolean).join(' · ');
  }
  if (p.indexOf('木板钱:') === 0) { const cust = p.slice('木板钱:'.length); return '🪵 木板钱' + (cust ? ' · ' + cust : ''); }
  if (_bsIsLiq(p)) { const c = p.slice(BS_LIQ_PREFIX.length); return '📦 Bintique 弃货' + (c ? ' · ' + c : ''); }
  if (p.indexOf('存支票:') === 0 || p.indexOf('取支票:') === 0) {
    const dep = p.indexOf('存支票:') === 0;
    const names = p.slice(4).split('|').filter(Boolean);
    return (dep ? '📥 存支票' : '📤 取支票') + (names.length ? ' · ' + names.join('、') : '');
  }
  if (p.indexOf('卡车费:') === 0) { const co = p.slice('卡车费:'.length); return '🚚 卡车费' + (co ? ' · ' + co : ''); }
  if (p.indexOf('内部转账:') === 0) { const co = p.slice('内部转账:'.length); return '🔁 内部转账' + (co ? ' · ' + co : ''); }
  if (p.indexOf('保险:') === 0) { const co = p.slice('保险:'.length); return '🛡️ 保险费' + (co ? ' · ' + co : ''); }
  if (p.indexOf('卸柜费:') === 0) { const co = p.slice('卸柜费:'.length); return '📦 卸柜账单' + (co ? ' · ' + co : ''); }
  if (p.indexOf('房租:') === 0) { const co = p.slice('房租:'.length); return '🏠 房租' + (co ? ' · ' + co : ''); }
  if (p.indexOf('换汇:') === 0) { const n = p.slice('换汇:'.length); return '💱 换汇' + (n ? ' · ' + n : ''); }
  if (p.indexOf('仓库押金:') === 0) { const w = p.slice('仓库押金:'.length); return '🏭 仓库押金' + (w ? ' · ' + w : ''); }
  if (p.indexOf('推荐费:') === 0) { const n = p.slice('推荐费:'.length); return '🤝 推荐费' + (n ? ' · ' + n : ''); }
  if (p.indexOf('发工资奖励:') === 0) { const n = p.slice('发工资奖励:'.length); return '🎁 发工资奖励' + (n ? ' · ' + n : ''); }
  if (p.indexOf('代收:') === 0) { const n = p.slice('代收:'.length); return '🤲 帮别人代收' + (n ? ' · ' + n : ''); }
  if (p.indexOf(BS_CNSTAFF_PREFIX) === 0) { const n = p.slice(BS_CNSTAFF_PREFIX.length); return '🇨🇳 国内员工工资' + (n ? ' · ' + n : ''); }
  if (p.indexOf(BS_K401_PREFIX) === 0) { const n = _bsK401Parse(p).join('、'); return '🏦 401K' + (n ? ' · ' + n : ''); }
  if (_bsIsLoan(p)) { const s = _bsLoanSentinel(p), l = _bsLoanParse(p); return (s === BS_PAYEE_LOAN ? '💵 借款' : s === BS_PAYEE_REPAY ? '🔄 还款' : '🔄 借款还款') + ((l.co || l.name) ? ' · ' + [l.co, l.name].filter(Boolean).join(' · ') : ''); }
  return p;
}
function _bsIsNA(box) { return !!(box && box.payee === BS_PAYEE_NA); }
// 木板钱这些客户的账单不用填账期等信息: 发票号都填了、银行到账 = 发票合计就算齐
const BS_PALLET_AMOUNT_ONLY = ['48'];
function _bsPalletAmountOnly(box) {
  return _bsPayeeKind(box) === 'pallet' && BS_PALLET_AMOUNT_ONLY.includes(_bsPalletParse(box.payee));
}
// 只认金额的木板客户: 金额对上了吗 (发票号都填了, 每张金额查得到或填了, 合计 = 银行到账)
function _bsPalletAmountOk(box) {
  const d = _bsAmtDiff(box);
  return !!d && Math.abs(d.diff) < 0.01;
}
function _bsNoteSatisfied(box) {
  if (_bsIsNA(box)) return true;
  if (box.payee === BS_PAYEE_CASH) return !_bsCashMissing(box).length;
  // 员工工资退回款: 必须填发票号 + 账期, 只写备注不算
  if (box.payee === BS_PAYEE_WAGERETURN) return _bsHasInvoiceInfo(box);
  if (box.note && String(box.note).trim()) return true;
  const kind = _bsPayeeKind(box);
  if (_bsPalletAmountOnly(box)) return _bsPalletAmountOk(box);
  if (kind === 'pallet' && _bsPalletParse(box.payee)
    && String(box.invoice_number || '').trim()
    && String(box.period_start || '').trim() && String(box.period_end || '').trim()) return true;
  if (kind === 'liq' && String(box.invoice_number || '').trim()) return true;
  if (kind === 'check' && _bsCheckParse(box.payee).names.length) return true;
  if (kind === 'truck' && _bsTruckParse(box.payee)) return true;
  if (kind === 'internal' && _bsInternalParse(box.payee)) return true;
  if (kind === 'insur' && _bsInsurParse(box.payee)) return true;
  if (kind === 'unload' && _bsUnloadParse(box.payee)
    && String(box.invoice_number || '').trim()
    && String(box.period_start || '').trim() && String(box.period_end || '').trim()) return true;
  if (kind === 'rent' && _bsRentParse(box.payee)) return true;
  if (kind === 'fx' && _bsFxParse(box.payee)) return true;
  if (kind === 'whdep' && _bsWhdepParse(box.payee)) return true;
  if (kind === 'referral' && _bsReferralParse(box.payee)) return true;
  if (kind === 'wagebonus' && _bsWageBonusParse(box.payee)) return true;
  if (kind === 'collect' && _bsCollectParse(box.payee)) return true;
  if (kind === 'cnstaff' && _bsCnStaffParse(box.payee)) return true;
  if (kind === 'k401' && _bsK401Parse(box.payee).length) return true;
  if (kind === 'loan' && _bsLoanParse(box.payee).name) return true;
  if ((kind === 'bankfee' || kind === 'office' || kind === 'compfee' || kind === 'meal' || kind === 'acct' || kind === 'personal') && String(box.purpose || '').trim()) return true;
  if (kind === 'employee' && String(box.invoice_number || '').trim()
    && String(box.period_start || '').trim() && String(box.period_end || '').trim()) return true;
  if (kind === 'company' && box.direction === 'in'
    && String(box.purpose || '').trim() && String(box.invoice_number || '').trim()
    && String(box.period_start || '').trim() && String(box.period_end || '').trim()) return true;
  return false;
}
function _bsPayeeKind(box) {
  const p = (box && box.payee) || '';
  if (p === BS_PAYEE_BANKFEE) return 'bankfee';
  if (p === BS_PAYEE_OFFICE) return 'office';
  if (p === BS_PAYEE_COMPFEE) return 'compfee';
  if (p === BS_PAYEE_MEAL) return 'meal';
  if (p === BS_PAYEE_ACCT) return 'acct';
  if (p === BS_PAYEE_WAGERETURN) return 'wagereturn';
  if (_bsIsEmp(p)) return 'employee';
  if (_bsIsPallet(p)) return 'pallet';
  if (_bsIsLiq(p)) return 'liq';
  if (_bsIsCheck(p)) return 'check';
  if (_bsIsTruck(p)) return 'truck';
  if (_bsIsInternal(p)) return 'internal';
  if (_bsIsInsur(p)) return 'insur';
  if (_bsIsUnload(p)) return 'unload';
  if (_bsIsRent(p)) return 'rent';
  if (_bsIsFx(p)) return 'fx';
  if (_bsIsWhdep(p)) return 'whdep';
  if (_bsIsReferral(p)) return 'referral';
  if (_bsIsWageBonus(p)) return 'wagebonus';
  if (_bsIsCollect(p)) return 'collect';
  if (_bsIsCnStaff(p)) return 'cnstaff';
  if (_bsIsK401(p)) return 'k401';
  if (_bsIsLoan(p)) return 'loan';
  if (BS_PAYEE_PEOPLE.includes(p)) return 'personal';
  if (p && p !== BS_PAYEE_CLAIM && p !== BS_PAYEE_CC && p !== BS_PAYEE_CC_BINTIQUE && p !== BS_PAYEE_CASH && p !== BS_PAYEE_CASH_DEP && p !== BS_PAYEE_LAWSUIT && p !== BS_PAYEE_LAWYER && p !== BS_PAYEE_NA && p !== BS_PAYEE_PAP && p !== BS_PAYEE_PAW && p !== BS_PAYEE_BINTIQUE && p !== BS_PAYEE_DREAMHORSE && p !== BS_PAYEE_DREAMHORSE_IN && p !== BS_PAYEE_RETURNED && p !== BS_PAYEE_TEST) return 'company';
  return 'none';
}
function _bsWantsInvoice(box) {
  const k = _bsPayeeKind(box);
  return k === 'employee' || k === 'unload' || k === 'pallet' || k === 'liq' || k === 'wagereturn' || k === 'truck' || (k === 'company' && box.direction === 'in');
}
function _bsHasInvoiceInfo(box) {
  return !!(String(box.invoice_number || '').trim() && String(box.period_start || '').trim() && String(box.period_end || '').trim());
}
// 选项统一走 /plaid/ann-options (admin/客服/会计都可读, 之前调 /admin/* 会让客服和会计拿到空列表)
let _bsOptsLoaded = false;
async function _bsEnsureOptions() {
  if (_bsOptsLoaded) return;
  try {
    const r = await annApi('/plaid/ann-options');
    const srt = a => (Array.isArray(a) ? a.filter(Boolean) : []).sort((x, y) => x.localeCompare(y));
    _bsReferrers = srt(r.referrers);
    _bsWarehouses = srt(r.warehouses);
    if (Array.isArray(r.cn_staff)) _bsCnStaff = r.cn_staff.filter(Boolean);
    if (Array.isArray(r.k401_names)) _bsK401Names = r.k401_names.filter(Boolean);
    const names = (Array.isArray(r.companies) ? r.companies.filter(Boolean) : []);
    // 员工小面板的「选择公司」只列合作公司, 不含下面补的额外收付款公司
    _bsPartnerCompanies = names.slice().sort((a, b) => a.localeCompare(b));
    BS_EXTRA_COMPANIES.forEach(n => { if (n && !names.includes(n)) names.push(n); });
    _bsCompanies = names.sort((a, b) => a.localeCompare(b));
    _bsOptsLoaded = true;
  } catch (_) {}
}
async function bsEnsureReferrers() { return _bsEnsureOptions(); }
async function bsEnsureWarehouses() { return _bsEnsureOptions(); }
async function bsEnsureCompanies() { return _bsEnsureOptions(); }
function _bsPayeeLabel(direction) { return direction === 'in' ? '谁付的' : '付给谁'; }
// 每个选项适用的收支方向: out=只在支出显示, in=只在收入显示, both=都显示。
// 银行直连的收支方向由交易金额定死, 所以下拉只列与方向相符的选项。
function _bsPayeeOptionDefs(direction) {
  return [
    // 最常用的两个放最前面, 免得在长列表里翻不到
    { v: BS_PAYEE_EMP, t: '👷 公司员工（填姓名）', d: 'both' },
    { v: BS_PAYEE_CNSTAFF, t: '🇨🇳 国内员工工资（选员工）', d: 'out' },
    { v: BS_PAYEE_K401, t: '🏦 401K（选人名）', d: 'both' },
    { v: BS_PAYEE_PALLET, t: direction === 'in' ? '🪵 木板钱（选客户）' : '🪵 木板钱（选供应商）', d: 'both' },
    { v: BS_PAYEE_LIQ, t: '📦 Bintique 弃货（选清货账单）', d: 'both' },
    { v: BS_PAYEE_UNLOAD, t: '📦 卸柜费用 · 支付卸柜账单（选公司）', d: 'out' },
    { v: BS_PAYEE_BANKFEE, t: '🏦 银行费用', d: 'out' },
    { v: BS_PAYEE_OFFICE, t: '🧾 公司办公费用（选分类）', d: 'out' },
    { v: BS_PAYEE_COMPFEE, t: '🏛️ 公司相关费用（税务/成立费，选分类）', d: 'out' },
    { v: BS_PAYEE_MEAL, t: '🍽️ 餐饮支出（选分类）', d: 'out' },
    { v: BS_PAYEE_ACCT, t: '🧮 会计费用（选分类）', d: 'out' },
    { v: BS_PAYEE_LAWSUIT, t: '⚖️ 诉讼费', d: 'out' },
    { v: BS_PAYEE_LAWYER, t: '👨‍⚖️ 律师费用', d: 'out' },
    { v: BS_PAYEE_CLAIM, t: '📋 Claim', d: 'both' },
    { v: BS_PAYEE_CC, t: '💳 还 Prime Anchor Point 信用卡', d: 'out' },
    { v: BS_PAYEE_CC_BINTIQUE, t: '💳 还 Bintique 信用卡', d: 'out' },
    // PAP/PAW 转账两个旧选项已被「公司内部银行转账（选公司）」覆盖, 不再提供;
    // 存过这两个值的旧标注会显示在「其他」分组里
    { v: BS_PAYEE_INTERNAL, t: '🏦 公司内部银行转账（选公司）', d: 'both' },
    { v: BS_PAYEE_LOAN, t: '💵 借款（可选公司，填姓名）', d: 'both' },
    { v: BS_PAYEE_REPAY, t: '🔄 还款（可选公司，填姓名）', d: 'both' },
    { v: BS_PAYEE_LOAN_OLD, t: '🔄 借款还款（旧，请改选借款或还款）', d: 'never' },
    { v: BS_PAYEE_BINTIQUE, t: '📦 Bintique 货款', d: 'both' },
    { v: BS_PAYEE_DREAMHORSE_IN, t: '📥 收到以梦为马的 eBay 货款', d: 'in' },
    { v: BS_PAYEE_DREAMHORSE, t: '↩️ 退回以梦为马的 eBay 货款', d: 'out' },
    { v: BS_PAYEE_CASH, t: '💵 取现金', d: 'out' },
    { v: BS_PAYEE_CASH_DEP, t: '💰 存现金', d: 'in' },
    { v: BS_PAYEE_RETURNED, t: '↩️ 退回款 Returned Payment', d: 'both' },
    { v: BS_PAYEE_WAGERETURN, t: '↩️ 员工工资退回款（填 Invoice）', d: 'in' },
    { v: BS_PAYEE_TEST, t: '🧪 测试转账 Test Transfer', d: 'both' },
    { v: BS_PAYEE_TRUCK, t: '🚚 卡车费（选公司）', d: 'out' },
    { v: BS_PAYEE_RENT, t: '🏠 付房租（选公司）', d: 'out' },
    { v: BS_PAYEE_INSUR, t: '🛡️ 保险费（选保险公司）', d: 'out' },
    { v: BS_PAYEE_FX, t: '💱 换汇（选对方）', d: 'both' },
    { v: BS_PAYEE_WHDEP, t: '🏭 仓库押金（选仓库）', d: 'out' },
    { v: BS_PAYEE_REFERRAL, t: '🤝 推荐费 Referral Fee（填推荐人）', d: 'out' },
    { v: BS_PAYEE_WAGEBONUS, t: '🎁 发工资奖励（填姓名）', d: 'out' },
    { v: BS_PAYEE_COLLECT, t: '🤲 帮别人代收（选代收的人）', d: 'in' },
    { v: BS_PAYEE_CHECK_DEP, t: '📥 存支票（选对方）', d: 'in' },
    { v: BS_PAYEE_CHECK_WD, t: '📤 取支票（选对方）', d: 'out' },
    { v: BS_PAYEE_NA, t: '🚫 无关', d: 'both' },
  ];
}
function _bsPayeeOptions(current, direction) {
  const opt = n => `<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`;
  const dir = direction === 'in' ? 'in' : 'out';
  const parts = [`<option value="">— 选择${_bsPayeeLabel(direction)} —</option>`];
  const known = [];
  _bsPayeeOptionDefs(dir).forEach(o => {
    known.push(o.v);
    // 方向不符的选项隐藏；已保存的当前值即使方向不符也保留可见, 免得旧标注显示成空
    if (o.d !== 'both' && o.d !== dir && o.v !== current) return;
    parts.push(`<option value="${esc(o.v)}"${o.v === current ? ' selected' : ''}>${o.t}</option>`);
  });
  parts.push(`<optgroup label="个人">${BS_PAYEE_PEOPLE.map(opt).join('')}</optgroup>`);
  if (_bsCompanies.length) parts.push(`<optgroup label="公司">${_bsCompanies.map(opt).join('')}</optgroup>`);
  known.push(...BS_PAYEE_PEOPLE, ..._bsCompanies);
  if (current && !known.includes(current)) parts.push(`<optgroup label="其他">${opt(current)}</optgroup>`);
  return parts.join('');
}

function _bsIsEmp(payee) { return typeof payee === 'string' && payee.indexOf(BS_EMP_PREFIX) === 0; }
function _bsEmpParse(payee) {
  if (!_bsIsEmp(payee)) return { co: '', name: '' };
  const rest = payee.slice(BS_EMP_PREFIX.length);
  const i = rest.indexOf('|');
  return i < 0 ? { co: '', name: rest } : { co: rest.slice(0, i), name: rest.slice(i + 1) };
}
function _bsEmpJoin(co, name) { return BS_EMP_PREFIX + (co || '') + '|' + (name || ''); }
// 一笔转账可以付给几个人、他们在几家公司干活（几张账单）：公司之间用「 + 」连，
// 姓名用逗号连（中英文逗号、顿号、分号都认）。
const BS_EMP_CO_SEP = ' + ';
function _bsEmpCos(payee) { return String(_bsEmpParse(payee).co || '').split(/\s\+\s/).map(s => s.trim()).filter(Boolean); }
function _bsEmpNames(payee) { return String(_bsEmpParse(payee).name || '').split(/[,，、;；]/).map(s => s.trim()).filter(Boolean); }
function _bsIsPallet(payee) { return typeof payee === 'string' && payee.indexOf(BS_PALLET_PREFIX) === 0; }
function _bsPalletParse(payee) { return _bsIsPallet(payee) ? payee.slice(BS_PALLET_PREFIX.length) : ''; }
function _bsPalletJoin(cust) { return BS_PALLET_PREFIX + (cust || ''); }
function _bsPalletCustOptions(current, direction) {
  const isIn = direction === 'in';
  const parts = [`<option value="">— 选择${isIn ? '客户' : '供应商'} —</option>`];
  const names = (isIn ? BS_PALLET_CUSTOMERS_IN : BS_PALLET_SUPPLIERS_OUT).slice();
  if (current && !names.includes(current)) names.push(current);
  names.forEach(n => parts.push(`<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`));
  return parts.join('');
}
function bsPalletUpdate(id, el) { bsUpdateBoxField(id, 'payee', _bsPalletJoin(el.value)); bsUpdateBoxSections(id); }
function _bsIsLiq(payee) { return typeof payee === 'string' && payee.indexOf(BS_LIQ_PREFIX) === 0; }
function _bsIsTruck(payee) { return typeof payee === 'string' && payee.indexOf(BS_TRUCK_PREFIX) === 0; }
function _bsTruckParse(payee) { return _bsIsTruck(payee) ? payee.slice(BS_TRUCK_PREFIX.length) : ''; }
function _bsTruckJoin(co) { return BS_TRUCK_PREFIX + (co || ''); }
function _bsTruckCoOptions(current) {
  const parts = ['<option value="">— 选择公司 —</option>'];
  const names = BS_TRUCK_COMPANIES.slice();
  if (current && !names.includes(current)) names.push(current);
  names.forEach(n => parts.push(`<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`));
  return parts.join('');
}
function bsTruckUpdate(id, el) { bsUpdateBoxField(id, 'payee', _bsTruckJoin(el.value)); bsUpdateBoxSections(id); _bsTruckInvsLoad(); _bsTruckDlRefresh(); _bsAnnCheckSchedule(id); }
function _bsIsInternal(payee) { return typeof payee === 'string' && payee.indexOf(BS_INTERNAL_PREFIX) === 0; }
function _bsInternalParse(payee) { return _bsIsInternal(payee) ? payee.slice(BS_INTERNAL_PREFIX.length) : ''; }
function _bsInternalJoin(co) { return BS_INTERNAL_PREFIX + (co || ''); }
function _bsInternalCoOptions(current) {
  const parts = ['<option value="">— 选择公司 —</option>'];
  const names = BS_INTERNAL_COMPANIES.slice();
  if (current && !names.includes(current)) names.push(current);
  names.forEach(n => parts.push(`<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`));
  return parts.join('');
}
function bsInternalUpdate(id, el) { bsUpdateBoxField(id, 'payee', _bsInternalJoin(el.value)); bsUpdateBoxSections(id); }
function _bsIsUnload(payee) { return typeof payee === 'string' && payee.indexOf(BS_UNLOAD_PREFIX) === 0; }
function _bsUnloadParse(payee) { return _bsIsUnload(payee) ? payee.slice(BS_UNLOAD_PREFIX.length) : ''; }
function _bsUnloadJoin(co) { return BS_UNLOAD_PREFIX + (co || ''); }
function bsUnloadUpdate(id, el) { bsUpdateBoxField(id, 'payee', _bsUnloadJoin((el.value || '').trim())); bsUpdateBoxSections(id); }
function _bsIsInsur(payee) { return typeof payee === 'string' && payee.indexOf(BS_INSUR_PREFIX) === 0; }
function _bsInsurParse(payee) { return _bsIsInsur(payee) ? payee.slice(BS_INSUR_PREFIX.length) : ''; }
function _bsInsurJoin(co) { return BS_INSUR_PREFIX + (co || ''); }
function bsInsurUpdate(id, el) { bsUpdateBoxField(id, 'payee', _bsInsurJoin((el.value || '').trim())); bsUpdateBoxSections(id); }
function _bsIsRent(payee) { return typeof payee === 'string' && payee.indexOf(BS_RENT_PREFIX) === 0; }
function _bsRentParse(payee) { return _bsIsRent(payee) ? payee.slice(BS_RENT_PREFIX.length) : ''; }
function _bsRentJoin(co) { return BS_RENT_PREFIX + (co || ''); }
function _bsRentCoOptions(current) {
  const parts = ['<option value="">— 选择公司 —</option>'];
  const names = BS_RENT_COMPANIES.slice();
  if (current && !names.includes(current)) names.push(current);
  names.forEach(n => parts.push(`<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`));
  return parts.join('');
}
function bsRentUpdate(id, el) { bsUpdateBoxField(id, 'payee', _bsRentJoin(el.value)); bsUpdateBoxSections(id); }
function _bsIsFx(payee) { return typeof payee === 'string' && payee.indexOf(BS_FX_PREFIX) === 0; }
function _bsFxParse(payee) { return _bsIsFx(payee) ? payee.slice(BS_FX_PREFIX.length) : ''; }
function _bsFxJoin(n) { return BS_FX_PREFIX + (n || ''); }
function _bsFxNameOptions(current) {
  const parts = ['<option value="">— 选择对方 —</option>'];
  const names = BS_FX_PEOPLE.slice();
  if (current && !names.includes(current)) names.push(current);
  names.forEach(n => parts.push(`<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`));
  return parts.join('');
}
function bsFxUpdate(id, el) { bsUpdateBoxField(id, 'payee', _bsFxJoin(el.value)); bsUpdateBoxSections(id); }
function _bsIsWhdep(payee) { return typeof payee === 'string' && payee.indexOf(BS_WHDEP_PREFIX) === 0; }
function _bsWhdepParse(payee) { return _bsIsWhdep(payee) ? payee.slice(BS_WHDEP_PREFIX.length) : ''; }
function _bsWhdepJoin(w) { return BS_WHDEP_PREFIX + (w || ''); }
function _bsWhdepCoOptions(current) {
  const parts = ['<option value="">— 选择仓库 —</option>'];
  const names = _bsWarehouses.slice();
  if (current && !names.includes(current)) names.push(current);
  names.forEach(n => parts.push(`<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`));
  return parts.join('');
}
function bsWhdepUpdate(id, el) { bsUpdateBoxField(id, 'payee', _bsWhdepJoin(el.value)); bsUpdateBoxSections(id); }
function _bsIsReferral(payee) { return typeof payee === 'string' && payee.indexOf(BS_REFERRAL_PREFIX) === 0; }
function _bsReferralParse(payee) { return _bsIsReferral(payee) ? payee.slice(BS_REFERRAL_PREFIX.length) : ''; }
function _bsReferralJoin(n) { return BS_REFERRAL_PREFIX + (n || ''); }
function bsReferralUpdate(id, el) { bsUpdateBoxField(id, 'payee', _bsReferralJoin((el.value || '').trim())); bsUpdateBoxSections(id); }
function _bsIsWageBonus(payee) { return typeof payee === 'string' && payee.indexOf(BS_WAGEBONUS_PREFIX) === 0; }
function _bsWageBonusParse(payee) { return _bsIsWageBonus(payee) ? payee.slice(BS_WAGEBONUS_PREFIX.length) : ''; }
function _bsWageBonusJoin(n) { return BS_WAGEBONUS_PREFIX + (n || ''); }
function bsWageBonusUpdate(id, el) { bsUpdateBoxField(id, 'payee', _bsWageBonusJoin((el.value || '').trim())); bsUpdateBoxSections(id); }
function _bsIsCollect(payee) { return typeof payee === 'string' && payee.indexOf(BS_COLLECT_PREFIX) === 0; }
function _bsCollectParse(payee) { return _bsIsCollect(payee) ? payee.slice(BS_COLLECT_PREFIX.length) : ''; }
function _bsCollectJoin(n) { return BS_COLLECT_PREFIX + (n || ''); }
function _bsCollectNameOptions(current) {
  const parts = ['<option value="">— 选择代收的人 —</option>'];
  const names = BS_COLLECT_PEOPLE.slice();
  if (current && !names.includes(current)) names.push(current);
  names.forEach(n => parts.push(`<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`));
  parts.push('<option value="__other__">其他（手动填写）…</option>');
  return parts.join('');
}
function _bsIsCnStaff(payee) { return typeof payee === 'string' && payee.indexOf(BS_CNSTAFF_PREFIX) === 0; }
function _bsCnStaffParse(payee) { return _bsIsCnStaff(payee) ? payee.slice(BS_CNSTAFF_PREFIX.length) : ''; }
function _bsCnStaffJoin(n) { return BS_CNSTAFF_PREFIX + (n || ''); }
function _bsCnStaffNameOptions(current) {
  const parts = ['<option value="">— 选择国内员工 —</option>'];
  const names = _bsCnStaff.slice();
  if (current && !names.includes(current)) names.push(current);
  names.forEach(n => parts.push(`<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`));
  parts.push('<option value="__add__">＋ 添加新员工…</option>');
  return parts.join('');
}
// 名单管理: 每个名字带 ✕ 可删, 删掉只影响以后的下拉, 不改已标注的交易
function _bsCnStaffListHtml(id) {
  return (_bsCnStaff.length ? _bsCnStaff.map(n => `<span style="display:inline-flex;align-items:center;gap:2px;background:#fff;border:1px solid #fecaca;border-radius:10px;padding:0 6px;margin:0 4px 4px 0;font-size:.74rem">${esc(n)}<a title="从名单删除" style="cursor:pointer;color:#dc2626" onclick="bsCnStaffRemove(${id},'${esc(n).replace(/'/g, '&#39;')}')">✕</a></span>`).join('') : '<span style="font-size:.74rem;color:var(--gray-400)">名单是空的</span>')
    + ` <a style="cursor:pointer;font-size:.74rem;color:#b91c1c;text-decoration:underline" onclick="bsCnStaffAdd(${id})">＋ 添加</a>`;
}
async function _bsCnStaffSave(names) {
  const r = await annApi('/plaid/ann-options/cn-staff', { method: 'POST', body: JSON.stringify({ names }) });
  if (!r || !Array.isArray(r.cn_staff)) throw new Error((r && r.error) || '保存失败');
  _bsCnStaff = r.cn_staff;
  // 抽屉里所有国内员工下拉 / 名单一起刷新
  document.querySelectorAll('.bs-box-item').forEach(item => {
    const bid = +item.dataset.id;
    const box = (_bsBoxList || []).find(b => b.id === bid);
    const sel = item.querySelector('.bs-bx-cnstaff-name');
    if (sel) sel.innerHTML = _bsCnStaffNameOptions(_bsCnStaffParse(box && box.payee));
    const lst = item.querySelector('.bs-cnstaff-list');
    if (lst) lst.innerHTML = _bsCnStaffListHtml(bid);
  });
}
async function bsCnStaffAdd(id) {
  const v = prompt('新的国内员工叫什么名字？', '');
  if (v == null || !v.trim()) return null;
  const val = v.trim().slice(0, 60);
  if (!_bsCnStaff.includes(val)) {
    try { await _bsCnStaffSave(_bsCnStaff.concat(val)); showToast('已添加 ' + val); }
    catch (e) { showToast(e.message || '添加失败', 'error'); return null; }
  }
  return val;
}
async function bsCnStaffRemove(id, name) {
  if (!await showConfirm(`从国内员工名单删除「${name}」？\n已经标注过的交易不受影响。`)) return;
  try { await _bsCnStaffSave(_bsCnStaff.filter(n => n !== name)); showToast('已删除 ' + name); }
  catch (e) { showToast(e.message || '删除失败', 'error'); }
}
async function bsCnStaffUpdate(id, el) {
  if (el.value === '__add__') {
    const box = (_bsBoxList || []).find(b => b.id === id);
    const cur = _bsCnStaffParse(box && box.payee);
    el.value = cur;
    const val = await bsCnStaffAdd(id);
    if (!val) return;
    const sel = document.querySelector(`.bs-box-item[data-id="${id}"] .bs-bx-cnstaff-name`) || el;
    sel.value = val;
    el = sel;
  }
  bsUpdateBoxField(id, 'payee', _bsCnStaffJoin(el.value)); bsUpdateBoxSections(id);
}
function _bsIsK401(payee) { return typeof payee === 'string' && payee.indexOf(BS_K401_PREFIX) === 0; }
function _bsK401Split(v) { return [...new Set(String(v || '').split(/[,，、;；]/).map(x => x.trim().slice(0, 60)).filter(Boolean))]; }
function _bsK401Parse(payee) { return _bsIsK401(payee) ? _bsK401Split(payee.slice(BS_K401_PREFIX.length)) : []; }
function _bsK401Join(names) { return BS_K401_PREFIX + names.join(', '); }
// 名字按下标取, 不把名字拼进 onclick (名字里带引号也没事)
function _bsK401All(payee) { return [...new Set([..._bsK401Names, ..._bsK401Parse(payee)])]; }
function _bsK401ListHtml(box) {
  const sel = _bsK401Parse(box && box.payee);
  return _bsK401All(box && box.payee).map((n, i) => `<span style="display:inline-flex;align-items:center;gap:.25rem;background:#fff;border:1px solid ${sel.includes(n) ? '#6366f1' : 'var(--gray-200)'};border-radius:10px;padding:1px 7px;margin:0 4px 4px 0;font-size:.8rem"><label style="display:inline-flex;align-items:center;gap:.25rem;cursor:pointer"><input type="checkbox"${sel.includes(n) ? ' checked' : ''} onchange="bsK401Toggle(${box.id},${i},this.checked)">${esc(n)}</label>${_bsK401Names.includes(n) ? `<a title="从名单删除（已标注的交易不受影响）" style="cursor:pointer;color:#dc2626" onclick="bsK401Remove(${box.id},${i})">✕</a>` : ''}</span>`).join('')
    || '<span style="font-size:.74rem;color:var(--gray-400)">还没有名字，在下面加一个</span>';
}
function _bsK401Refresh(id) {
  const box = (_bsBoxList || []).find(b => b.id === id);
  const el = document.querySelector(`.bs-box-item[data-id="${id}"] .bs-k401-list`);
  if (box && el) el.innerHTML = _bsK401ListHtml(box);
}
function _bsK401Set(id, names) {
  bsUpdateBoxField(id, 'payee', _bsK401Join(names)); bsUpdateBoxSections(id); _bsK401Refresh(id);
}
function bsK401Toggle(id, i, on) {
  const box = (_bsBoxList || []).find(b => b.id === id); if (!box) return;
  const n = _bsK401All(box.payee)[i], cur = _bsK401Parse(box.payee).filter(x => x !== n);
  _bsK401Set(id, on ? cur.concat(n) : cur);
}
// 只告诉服务器加谁 / 删谁, 不整份覆盖: 两个人同时加名字不会互相冲掉
async function _bsK401Save(change) {
  const r = await annApi('/plaid/ann-options/k401-names', { method: 'POST', body: JSON.stringify(change) });
  if (!r || !Array.isArray(r.k401_names)) throw new Error((r && r.error) || '保存失败');
  _bsK401Names = r.k401_names;
}
async function bsK401Add(id) {
  const inp = document.querySelector(`.bs-box-item[data-id="${id}"] .bs-bx-k401-new`);
  // 名单里已有同名 (大小写不同) 的就用名单里的写法, 不加出两个
  const names = _bsK401Split(inp && inp.value).map(n => _bsK401Names.find(x => x.toLowerCase() === n.toLowerCase()) || n);
  if (!names.length) { if (inp) inp.focus(); return; }
  try { await _bsK401Save({ add: names }); }
  catch (e) { showToast(e.message || '添加失败', 'error'); return; }
  const box = (_bsBoxList || []).find(b => b.id === id); if (!box) return;
  if (inp) inp.value = '';
  _bsK401Set(id, [...new Set([..._bsK401Parse(box.payee), ...names])]);
}
async function bsK401Remove(id, i) {
  const box = (_bsBoxList || []).find(b => b.id === id); if (!box) return;
  const n = _bsK401All(box.payee)[i];
  if (!await showConfirm(`从 401K 名单删除「${n}」？\n已经标注过的交易不受影响。`)) return;
  try { await _bsK401Save({ remove: n }); } catch (e) { showToast(e.message || '删除失败', 'error'); return; }
  _bsK401Refresh(id);
}
function bsCollectUpdate(id, el) {
  if (el.value === '__other__') {
    const box = (_bsBoxList || []).find(b => b.id === id);
    const cur = _bsCollectParse(box && box.payee);
    const v = prompt('代收的人叫什么名字？', cur);
    if (v == null || !v.trim()) { el.value = cur; return; }
    const val = v.trim();
    if (![...el.options].some(o => o.value === val)) {
      const opt = document.createElement('option');
      opt.value = val; opt.textContent = val;
      el.insertBefore(opt, el.querySelector('option[value="__other__"]'));
    }
    el.value = val;
  }
  bsUpdateBoxField(id, 'payee', _bsCollectJoin(el.value)); bsUpdateBoxSections(id);
}
const _BS_LOAN_KINDS = [[BS_PAYEE_LOAN_OLD, BS_LOAN_PREFIX], [BS_PAYEE_LOAN, BS_BORROW_PREFIX], [BS_PAYEE_REPAY, BS_REPAY_PREFIX]];
function _bsLoanKind(payee) { return typeof payee === 'string' ? (_BS_LOAN_KINDS.find(k => payee.indexOf(k[1]) === 0) || null) : null; }
function _bsIsLoan(payee) { return !!_bsLoanKind(payee); }
function _bsLoanSentinel(payee) { const k = _bsLoanKind(payee); return k ? k[0] : ''; }
function _bsIsLoanSentinel(v) { return _BS_LOAN_KINDS.some(k => k[0] === v); }
function _bsLoanParse(payee) {
  const k = _bsLoanKind(payee);
  if (!k) return { co: '', name: '' };
  const rest = payee.slice(k[1].length);
  const i = rest.indexOf('|');
  return i < 0 ? { co: '', name: rest } : { co: rest.slice(0, i), name: rest.slice(i + 1) };
}
function _bsLoanJoin(sentinel, co, name) { const k = _BS_LOAN_KINDS.find(x => x[0] === sentinel) || _BS_LOAN_KINDS[1]; return k[1] + (co || '') + '|' + (name || ''); }
function _bsLoanCoOptions(current) {
  const parts = ['<option value="">— 不选公司（个人）—</option>'];
  const names = [...new Set([...BS_LENDERS, ...BS_INTERNAL_COMPANIES, ..._bsCompanies])];
  if (current && !names.includes(current)) names.push(current);
  names.forEach(n => parts.push(`<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`));
  return parts.join('');
}
function bsLoanUpdate(id, el) {
  const wrap = el.closest('.bs-loan-wrap');
  if (!wrap) return;
  const co = wrap.querySelector('.bs-bx-loan-co').value;
  const name = wrap.querySelector('.bs-bx-loan-name').value.trim();
  // 借款 / 还款 看上面「付给谁」下拉当前选的是哪个
  const item = wrap.closest('.bs-box-item');
  const psel = item && item.querySelector('.bs-bx-payee');
  const box = (_bsBoxList || []).find(b => b.id === id);
  const sentinel = psel && _bsIsLoanSentinel(psel.value) ? psel.value : _bsLoanSentinel(box && box.payee);
  bsUpdateBoxField(id, 'payee', _bsLoanJoin(sentinel, co, name));
  bsUpdateBoxSections(id);
}
function _bsIsCheck(payee) { return typeof payee === 'string' && (payee.indexOf(BS_CHECK_DEP_PREFIX) === 0 || payee.indexOf(BS_CHECK_WD_PREFIX) === 0); }
function _bsCheckParse(payee) {
  if (typeof payee !== 'string') return { type: '', names: [] };
  if (payee.indexOf(BS_CHECK_DEP_PREFIX) === 0) return { type: 'dep', names: payee.slice(BS_CHECK_DEP_PREFIX.length).split('|').filter(Boolean) };
  if (payee.indexOf(BS_CHECK_WD_PREFIX) === 0) return { type: 'wd', names: payee.slice(BS_CHECK_WD_PREFIX.length).split('|').filter(Boolean) };
  return { type: '', names: [] };
}
function _bsCheckJoin(type, names) { return (type === 'wd' ? BS_CHECK_WD_PREFIX : BS_CHECK_DEP_PREFIX) + names.join('|'); }
function _bsCheckPartyGroups() {
  return [
    { label: '个人', names: BS_PAYEE_PEOPLE },
    { label: '客户', names: [...new Set([...BS_PALLET_CUSTOMERS_IN, ...BS_PALLET_SUPPLIERS_OUT])] },
    { label: '公司', names: _bsCompanies },
  ];
}
function _bsCheckPartyCheckboxes(box) {
  const sel = new Set(_bsCheckParse(box.payee).names);
  const seen = new Set();
  const cb = n => `<label style="display:inline-flex;align-items:center;gap:.2rem;font-size:.78rem;white-space:nowrap"><input type="checkbox" value="${esc(n)}"${sel.has(n) ? ' checked' : ''} onchange="bsCheckUpdate(${box.id})">${esc(n)}</label>`;
  let html = '';
  _bsCheckPartyGroups().forEach(g => {
    const names = (g.names || []).filter(n => n && !seen.has(n) && (seen.add(n), true));
    if (!names.length) return;
    html += `<div style="font-size:.7rem;color:var(--gray-400);margin:.25rem 0 .1rem">${g.label}</div><div style="display:flex;flex-wrap:wrap;gap:.2rem .6rem">${names.map(cb).join('')}</div>`;
  });
  const extra = _bsCheckParse(box.payee).names.filter(n => !seen.has(n));
  if (extra.length) html += `<div style="font-size:.7rem;color:var(--gray-400);margin:.25rem 0 .1rem">其他</div><div style="display:flex;flex-wrap:wrap;gap:.2rem .6rem">${extra.map(cb).join('')}</div>`;
  return html;
}
function bsCheckUpdate(id) {
  const box = _bsBoxList.find(b => b.id === id);
  const item = document.querySelector(`.bs-box-item[data-id="${id}"]`);
  if (!box || !item) return;
  const type = _bsCheckParse(box.payee).type || 'dep';
  const names = [...item.querySelectorAll('.bs-check-wrap input[type=checkbox]:checked')].map(c => c.value);
  bsUpdateBoxField(id, 'payee', _bsCheckJoin(type, names));
}
function _bsCompanyOptions(current) {
  const parts = ['<option value="">— 选择公司 —</option>'];
  const names = (_bsPartnerCompanies.length ? _bsPartnerCompanies : _bsCompanies).slice();
  if (current && !names.includes(current)) names.push(current);
  names.forEach(n => parts.push(`<option value="${esc(n)}"${n === current ? ' selected' : ''}>${esc(n)}</option>`));
  return parts.join('');
}
function bsPayeeSelChange(id, sel) {
  const item = sel.closest('.bs-box-item');
  const _bx0 = _bsBoxList.find(b => b.id === id);
  const wasEmp = !!(_bx0 && _bsIsEmp(_bx0.payee));
  const wasRepay = _bsIsRepay(_bx0);
  const wasLiq = !!(_bx0 && _bsIsLiq(_bx0.payee));
  const wrap = item.querySelector('.bs-emp-wrap');
  const pwrap = item.querySelector('.bs-pallet-wrap');
  const cwrap = item.querySelector('.bs-check-wrap');
  const twrap = item.querySelector('.bs-truck-wrap');
  const uwrap = item.querySelector('.bs-unload-wrap');
  const rwrap = item.querySelector('.bs-rent-wrap');
  const wwrap = item.querySelector('.bs-whdep-wrap');
  const xwrap = item.querySelector('.bs-fx-wrap');
  const fwrap = item.querySelector('.bs-referral-wrap');
  const bwrap = item.querySelector('.bs-wagebonus-wrap');
  const dwrap = item.querySelector('.bs-collect-wrap');
  const cnwrap = item.querySelector('.bs-cnstaff-wrap');
  const kwrap = item.querySelector('.bs-k401-wrap');
  const lwrap = item.querySelector('.bs-loan-wrap');
  const iwrap = item.querySelector('.bs-internal-wrap');
  const nwrap = item.querySelector('.bs-insur-wrap');
  const hideAll = () => { if (wrap) wrap.style.display = 'none'; if (pwrap) pwrap.style.display = 'none'; if (cwrap) cwrap.style.display = 'none'; if (twrap) twrap.style.display = 'none'; if (iwrap) iwrap.style.display = 'none'; if (nwrap) nwrap.style.display = 'none'; if (uwrap) uwrap.style.display = 'none'; if (rwrap) rwrap.style.display = 'none'; if (wwrap) wwrap.style.display = 'none'; if (xwrap) xwrap.style.display = 'none'; if (fwrap) fwrap.style.display = 'none'; if (bwrap) bwrap.style.display = 'none'; if (dwrap) dwrap.style.display = 'none'; if (cnwrap) cnwrap.style.display = 'none'; if (kwrap) kwrap.style.display = 'none'; if (lwrap) lwrap.style.display = 'none'; };
  if (sel.value === BS_PAYEE_EMP) {
    hideAll();
    const bx = _bsBoxList.find(b => b.id === id);
    if (bx && !_bsIsEmp(bx.payee)) bsUpdateBoxField(id, 'payee', _bsEmpJoin('', ''));
  } else if (sel.value === BS_PAYEE_PALLET) {
    hideAll();
    if (pwrap) { pwrap.style.display = ''; const c = pwrap.querySelector('.bs-bx-pallet-cust'); if (c) { c.focus(); bsPalletUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_LIQ) {
    hideAll();
    if (!wasLiq) bsUpdateBoxField(id, 'payee', BS_LIQ_PREFIX);
  } else if (sel.value === BS_PAYEE_TRUCK) {
    hideAll();
    if (twrap) { twrap.style.display = ''; const c = twrap.querySelector('.bs-bx-truck-co'); if (c) { c.focus(); bsTruckUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_INTERNAL) {
    hideAll();
    if (iwrap) { iwrap.style.display = ''; const c = iwrap.querySelector('.bs-bx-internal-co'); if (c) { c.focus(); bsInternalUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_INSUR) {
    hideAll();
    if (nwrap) { nwrap.style.display = ''; const c = nwrap.querySelector('.bs-bx-insur-co'); if (c) { c.focus(); bsInsurUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_UNLOAD) {
    hideAll();
    if (uwrap) { uwrap.style.display = ''; const c = uwrap.querySelector('.bs-bx-unload-co'); if (c) { c.focus(); bsUnloadUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_RENT) {
    hideAll();
    if (rwrap) {
      rwrap.style.display = '';
      const c = rwrap.querySelector('.bs-bx-rent-co');
      if (c) { if (!c.value && BS_RENT_COMPANIES.length === 1) c.value = BS_RENT_COMPANIES[0]; c.focus(); bsRentUpdate(id, c); }
    }
  } else if (sel.value === BS_PAYEE_FX) {
    hideAll();
    if (xwrap) { xwrap.style.display = ''; const c = xwrap.querySelector('.bs-bx-fx-name'); if (c) { c.focus(); bsFxUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_WHDEP) {
    hideAll();
    if (wwrap) { wwrap.style.display = ''; const c = wwrap.querySelector('.bs-bx-whdep-co'); if (c) { c.focus(); bsWhdepUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_REFERRAL) {
    hideAll();
    if (fwrap) { fwrap.style.display = ''; const c = fwrap.querySelector('.bs-bx-referral-name'); if (c) { c.focus(); bsReferralUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_WAGEBONUS) {
    hideAll();
    if (bwrap) { bwrap.style.display = ''; const c = bwrap.querySelector('.bs-bx-wagebonus-name'); if (c) { c.focus(); bsWageBonusUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_COLLECT) {
    hideAll();
    if (dwrap) { dwrap.style.display = ''; const c = dwrap.querySelector('.bs-bx-collect-name'); if (c) { if (!c.value && BS_COLLECT_PEOPLE.length === 1) c.value = BS_COLLECT_PEOPLE[0]; c.focus(); bsCollectUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_CNSTAFF) {
    hideAll();
    if (cnwrap) { cnwrap.style.display = ''; const c = cnwrap.querySelector('.bs-bx-cnstaff-name'); if (c) { c.focus(); bsCnStaffUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_K401) {
    hideAll();
    if (kwrap) { kwrap.style.display = ''; if (!_bsIsK401(_bx0 && _bx0.payee)) _bsK401Set(id, []); const c = kwrap.querySelector('.bs-bx-k401-new'); if (c) c.focus(); }
  } else if (_bsIsLoanSentinel(sel.value)) {
    hideAll();
    if (lwrap) { lwrap.style.display = ''; const c = lwrap.querySelector('.bs-bx-loan-co'); if (c) { c.focus(); bsLoanUpdate(id, c); } }
  } else if (sel.value === BS_PAYEE_CHECK_DEP || sel.value === BS_PAYEE_CHECK_WD) {
    hideAll();
    const type = sel.value === BS_PAYEE_CHECK_WD ? 'wd' : 'dep';
    const box = _bsBoxList.find(b => b.id === id);
    const prev = box ? _bsCheckParse(box.payee).names : [];
    bsUpdateBoxField(id, 'payee', _bsCheckJoin(type, prev));
    if (cwrap) cwrap.style.display = '';
  } else {
    hideAll();
    bsUpdateBoxField(id, 'payee', sel.value);
  }
  bsUpdateBoxSections(id);
  const _bx1 = _bsBoxList.find(b => b.id === id);
  if (_bx1 && (wasEmp !== _bsIsEmp(_bx1.payee) || wasRepay !== _bsIsRepay(_bx1) || wasLiq !== _bsIsLiq(_bx1.payee))) _bsRenderBoxPanel();
}
function bsUpdateBoxSections(id) {
  const box = _bsBoxList.find(b => b.id === id);
  const item = document.querySelector(`.bs-box-item[data-id="${id}"]`);
  if (!box || !item) return;
  const kind = _bsPayeeKind(box);
  const isIn = box.direction === 'in';
  const fw = item.querySelector('.bs-fee-wrap');
  const pw = item.querySelector('.bs-personal-wrap');
  const iw = item.querySelector('.bs-income-wrap');
  const pr = item.querySelector('.bs-purpose-row');
  const por = item.querySelector('.bs-portion-row');
  const plw = item.querySelector('.bs-pallet-wrap');
  const ckw = item.querySelector('.bs-check-wrap');
  const tkw = item.querySelector('.bs-truck-wrap');
  const inw = item.querySelector('.bs-internal-wrap');
  const ulw = item.querySelector('.bs-unload-wrap');
  const rtw = item.querySelector('.bs-rent-wrap');
  const whw = item.querySelector('.bs-whdep-wrap');
  const ofw = item.querySelector('.bs-office-wrap');
  const cfw = item.querySelector('.bs-compfee-wrap');
  const mlw = item.querySelector('.bs-meal-wrap');
  const acw = item.querySelector('.bs-acct-wrap');
  if (cfw) cfw.style.display = kind === 'compfee' ? '' : 'none';
  if (mlw) mlw.style.display = kind === 'meal' ? '' : 'none';
  if (acw) acw.style.display = kind === 'acct' ? '' : 'none';
  if (plw) plw.style.display = kind === 'pallet' ? '' : 'none';
  if (ckw) ckw.style.display = kind === 'check' ? '' : 'none';
  if (tkw) tkw.style.display = kind === 'truck' ? '' : 'none';
  if (inw) inw.style.display = kind === 'internal' ? '' : 'none';
  if (ulw) ulw.style.display = kind === 'unload' ? '' : 'none';
  const insw = item.querySelector('.bs-insur-wrap');
  if (insw) insw.style.display = kind === 'insur' ? '' : 'none';
  if (rtw) rtw.style.display = kind === 'rent' ? '' : 'none';
  const fxwEl = item.querySelector('.bs-fx-wrap');
  if (fxwEl) fxwEl.style.display = kind === 'fx' ? '' : 'none';
  if (whw) whw.style.display = kind === 'whdep' ? '' : 'none';
  const rfw = item.querySelector('.bs-referral-wrap');
  if (rfw) rfw.style.display = kind === 'referral' ? '' : 'none';
  const wbw = item.querySelector('.bs-wagebonus-wrap');
  if (wbw) wbw.style.display = kind === 'wagebonus' ? '' : 'none';
  const clw = item.querySelector('.bs-collect-wrap');
  if (clw) clw.style.display = kind === 'collect' ? '' : 'none';
  const cnw = item.querySelector('.bs-cnstaff-wrap');
  if (cnw) cnw.style.display = kind === 'cnstaff' ? '' : 'none';
  const k4w = item.querySelector('.bs-k401-wrap');
  if (k4w) k4w.style.display = kind === 'k401' ? '' : 'none';
  const lnw = item.querySelector('.bs-loan-wrap');
  if (lnw) lnw.style.display = kind === 'loan' ? '' : 'none';
  if (ofw) ofw.style.display = kind === 'office' ? '' : 'none';
  if (fw) fw.style.display = kind === 'bankfee' ? '' : 'none';
  if (pw) pw.style.display = kind === 'personal' ? '' : 'none';
  if (iw) iw.style.display = _bsWantsInvoice(box) ? '' : 'none';
  if (kind === 'truck') _bsTruckInvsLoad();
  if (box.id === _annOpenId) _bsTruckDlRefresh();
  if (pr) pr.style.display = (kind === 'company' && isIn) ? '' : 'none';
  if (por) por.style.display = kind === 'employee' ? '' : 'none';
}
function _bsAmtFilled(box) { if (_bsIsNA(box)) return true; const v = parseFloat(box && box.amount); return !isNaN(v) && v !== 0; }
function _bsDateInRange(d) {
  if (!d) return true;
  const s = _bsEdRange.start, e = _bsEdRange.end;
  if (!s && !e) return true;
  if (s && d < s) return false;
  if (e && d > e) return false;
  return true;
}
function _bsRangeLabel() { return `${_bsEdRange.start || '…'} ~ ${_bsEdRange.end || '…'}`; }
function _bsDateOk(box) { return _bsIsNA(box) || (!!(box && box.txn_date) && _bsDateInRange(box.txn_date)); }
function _bsPortionOk(box) { return _bsPayeeKind(box) !== 'employee' || !!(box && box.pay_portion); }
function bsRecolorPortion(el) {
  const f = !!el.value;
  el.style.borderColor = f ? 'var(--gray-200)' : '#dc2626';
  el.style.background = f ? '' : '#fff5f5';
}
function bsValidateBoxDates(id) {
  const box = _bsBoxList.find(b => b.id === id);
  const item = document.querySelector(`.bs-box-item[data-id="${id}"]`);
  if (!box || !item) return true;
  const el = item.querySelector('.bs-bx-date');
  const empty = !box.txn_date && !_bsIsNA(box);
  const outOfRange = box.txn_date && !_bsDateInRange(box.txn_date);
  const bad = empty || outOfRange;
  if (el) { el.style.borderColor = bad ? '#dc2626' : 'var(--gray-200)'; el.style.background = bad ? '#fff5f5' : ''; }
  const errEl = item.querySelector('.bs-date-err');
  if (errEl) errEl.textContent = outOfRange ? `⚠️ 交易日期 ${box.txn_date} 不在账单周期（${_bsRangeLabel()}）内` : '';
  return !bad;
}
function bsAmtInput(id, el) {
  const box = _bsBoxList.find(b => b.id === id);
  if (box) box.amount = el.value;
  const f = !!el.value.trim() && parseFloat(el.value) !== 0 && !isNaN(parseFloat(el.value));
  el.style.borderColor = f ? 'var(--gray-200)' : '#dc2626';
  el.style.background = f ? '' : '#fff5f5';
}
// 免填备注还差哪些字段 (备注框提示和列表徽章共用): 公司收入等类型把
// 用途/发票号/账期 填齐备注就是选填, 缺哪个点名哪个; 没有免填路径的返回 []。
function _bsNoteMissing(box) {
  if (box.payee === BS_PAYEE_CASH) return _bsCashMissing(box);
  const kind = _bsPayeeKind(box);
  const missing = [];
  if (kind === 'wagereturn') {
    if (!String(box.invoice_number || '').trim()) missing.push('发票号');
    if (!String(box.period_start || '').trim() || !String(box.period_end || '').trim()) missing.push('账期');
  } else if (kind === 'company' && box.direction === 'in') {
    if (!String(box.purpose || '').trim()) missing.push('用途');
    if (!String(box.invoice_number || '').trim()) missing.push('发票号');
    if (!String(box.period_start || '').trim() || !String(box.period_end || '').trim()) missing.push('账期');
  } else if (_bsPalletAmountOnly(box)) {
    // 只要发票号 + 金额对得上; 金额对不上的走「差额」提示 (要写备注说明)
    if (!_bsInvItems(box).some(it => String(it.inv || '').trim())) missing.push('账单号');
    else if (!_bsAmtDiff(box)) missing.push('账单金额');
  } else if (kind === 'pallet' || kind === 'unload' || kind === 'employee') {
    if (!String(box.invoice_number || '').trim()) missing.push(kind === 'pallet' ? '账单号' : '发票号');
    if (!String(box.period_start || '').trim() || !String(box.period_end || '').trim()) missing.push('账期');
  } else if (kind === 'liq') {
    if (!String(box.invoice_number || '').trim()) missing.push('清货账单');
  } else if (kind === 'k401') {
    if (!_bsK401Parse(box.payee).length) missing.push('人名');
  } else if (kind === 'bankfee' || kind === 'office' || kind === 'compfee' || kind === 'meal' || kind === 'acct' || kind === 'personal') {
    if (!String(box.purpose || '').trim()) missing.push('用途');
  }
  return missing;
}
// 备注框占位提示: 不满足免填条件时直接说缺什么, 别让人猜「为什么要我备注」
function _bsNoteHint(box) {
  if (_bsNoteSatisfied(box)) return '原因 / 备注（选填）';
  if (box.payee === BS_PAYEE_WAGERETURN) return '员工工资退回款：必须在上面 Invoice 里填「' + _bsNoteMissing(box).join('、') + '」（只写备注不行）';
  const missing = _bsNoteMissing(box);
  return missing.length ? `原因 / 备注（需补上——或把「${missing.join('、')}」填上即可免填）` : '原因 / 备注（需补上）';
}
// 多条备注: 一笔交易可写好几条原因, 每条各带一个金额 (存 note_items JSON [{t, amt}])。
// note 字段仍存拼好的整段文字 ("原因A $100；原因B $200"), 其他地方的显示 / 必填检查照旧用 note。
function _bsNoteItems(box) {
  let a = box.note_items;
  if (typeof a === 'string') { try { a = JSON.parse(a || '[]'); } catch (e) { a = []; } }
  if (!Array.isArray(a)) a = [];
  a = a.map(x => ({ t: String((x && x.t) || ''), amt: String((x && x.amt) || ''),
    // 取现金每笔: 公司 / 员工姓名 / Invoice / 账期 / 柜号
    kind: String((x && x.kind) || ''), co: String((x && x.co) || ''), who: String((x && x.who) || ''), inv: String((x && x.inv) || ''), ps: String((x && x.ps) || ''), pe: String((x && x.pe) || ''), ctr: String((x && x.ctr) || '') }));
  // 旧标注只有 note 没有 note_items (或 note 是别处自动写的): 当成一条备注
  if (!a.some(x => x.t.trim() || x.co || x.who || x.inv || x.ctr || BS_NOTE_KIND_TAG[x.kind] || BS_REPAY_TAG[x.kind])) a = [{ co: '', who: '', inv: '', ps: '', pe: '', ctr: '', ...(a[0] || {}), t: String(box.note || ''), amt: (a[0] && a[0].amt) || '' }].concat(a.slice(1));
  return a;
}
// 一条备注的文字: 取现金的 公司 / 员工 / Invoice / 账期 / 柜号 也拼进去 (列表 / 搜索 / 必填检查都看 note)
function _bsNoteLabel(x) {
  return [BS_CASH_KIND_TAG[x.kind] || BS_NOTE_KIND_TAG[x.kind] || (x.t.includes(BS_REPAY_TAG[x.kind]) ? '' : BS_REPAY_TAG[x.kind]) || '', x.co, x.who, x.inv, x.ps || x.pe ? _bsCashPeriod(x.ps, x.pe) : '', x.ctr ? '柜 ' + x.ctr : '', x.t.trim()].filter(Boolean).join(' ');
}
function _bsNoteJoin(items) {
  const filled = items.filter(x => _bsNoteLabel(x) || x.amt.trim());
  if (filled.length === 1 && !filled[0].amt.trim()) return _bsNoteLabel(filled[0]);
  return filled.map(x => {
    const n = parseFloat(x.amt);
    return (_bsNoteLabel(x) + (isNaN(n) ? '' : ' ' + money(n))).trim();
  }).join('；');
}
// ── 备注每条可选类型: 备注 / 车补 / 介绍费 / 其他金额 ──
// 车补、介绍费、其他金额 是这笔付款里除发票以外的钱, 加进应付合计和银行金额核对;
// 普通「备注」的金额只是说明, 不加进去。
const BS_NOTE_KINDS = [['', '📝 备注'], ['car', '🚗 车补'], ['ref', '🤝 介绍费'], ['other', '➕ 其他金额']];
const BS_NOTE_KIND_TAG = { car: '车补', ref: '介绍费', other: '其他' };
// ── 还款拆成 本金 / 融资费用: 也存在 note_items 里 (kind = prin / fin), 但在还款框里填, 不列在备注里 ──
// 不进 BS_NOTE_KIND_TAG: 那几种会加进发票应付合计, 这两种只是把这笔钱分开
const BS_REPAY_TAG = { prin: '本金', fin: '融资费用' };
const BS_REPAY_KINDS = [['prin', '💰 本金'], ['fin', '🏷️ 融资费用']];
function _bsIsRepay(box) { return !!box && _bsLoanSentinel(box.payee) === BS_PAYEE_REPAY; }
function _bsRepayParts(box) {
  const out = { prin: null, fin: null };
  if (_bsIsRepay(box)) _bsNoteItems(box).forEach(x => {
    const n = parseFloat(x.amt);
    if (BS_REPAY_TAG[x.kind] && !isNaN(n)) out[x.kind] = Math.round(((out[x.kind] || 0) + n) * 100) / 100;
  });
  return out;
}
function _bsRepaySplitHtml(box) {
  const items = _bsNoteItems(box);
  const inp = 'box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff';
  const row = (k, t, it, i) => `<div style="display:flex;gap:.3rem;align-items:center;margin-top:.3rem">
      <span style="flex:0 0 78px;font-size:.78rem;font-weight:600;color:#15803d">${t}</span>
      <span style="color:#94a3b8;font-size:.82rem">$</span>
      <input type="number" step="0.01" min="0" class="bs-bx-repay-${k}" placeholder="金额" value="${esc(it ? it.amt : '')}" onchange="bsRepaySet(${box.id},'${k}',${i},'amt',this.value)" style="width:96px;${inp}">
      <input type="text" placeholder="说明（可选）" value="${esc(it ? it.t : '')}" onchange="bsRepaySet(${box.id},'${k}',${i},'t',this.value)" style="flex:1;min-width:0;${inp}">
    </div>`;
  const rows = BS_REPAY_KINDS.map(([k, t]) => {
    const mine = items.filter(it => it.kind === k);
    return (mine.length ? mine : [null]).map((it, i) => row(k, t, it, i)).join('');
  }).join('');
  return `<div style="font-size:.72rem;color:#15803d;margin-top:.45rem">✂️ 拆开这笔还款 ${money(Math.abs(Number(box.amount) || 0))}：填一个，另一个自动算</div>${rows}`;
}
// ord = 同一种里的第几条。不重画面板 (会打断正在输入的光标), 自动算出来的金额就地填进另一个框
function bsRepaySet(id, kind, ord, key, val) {
  const box = _bsBoxList.find(b => b.id === id); if (!box) return;
  const items = _bsNoteItems(box);
  let it = items.filter(x => x.kind === kind)[ord];
  if (!it) { it = { t: '', amt: '', kind }; items.push(it); }
  it[key] = String(val || '').trim();
  const n = parseFloat(it.amt);
  if (key === 'amt' && n >= 0) {
    // 另一个 = 银行金额 − 其余各条; 同一种有好几条的不自动算 (不知道该改哪条)
    const other = kind === 'prin' ? 'fin' : 'prin';
    const others = items.filter(x => x.kind === other);
    if (others.length <= 1) {
      const rest = items.filter(x => x.kind !== other).reduce((s, x) => s + (parseFloat(x.amt) || 0), 0);
      const left = Math.round((Math.abs(Number(box.amount) || 0) - rest) * 100) / 100;
      if (left < 0) showToast('加起来超过这笔还款的金额了，请检查', 'error', 4000);
      else {
        if (others[0]) others[0].amt = left.toFixed(2);
        else items.push({ t: '', amt: left.toFixed(2), kind: other });
        const el = document.querySelector(`.bs-box-item[data-id="${id}"] .bs-bx-repay-${other}`);
        if (el) el.value = left.toFixed(2);
      }
    }
  }
  // 金额和说明都清空了 = 去掉这一条 (后面备注的序号变了, 要重画)
  const gone = !it.t && !it.amt;
  if (gone) items.splice(items.indexOf(it), 1);
  _bsNoteItemsSave(box, items);
  if (gone) _bsRenderBoxPanel();
}
function _bsExtras(box) {
  if (!box || box.payee === BS_PAYEE_CASH) return { sum: 0, parts: [] };
  const parts = [];
  for (const x of _bsNoteItems(box)) {
    const tag = BS_NOTE_KIND_TAG[x.kind];
    const n = parseFloat(x.amt);
    if (tag && !isNaN(n) && n !== 0) parts.push({ label: x.kind === 'other' && x.t.trim() ? x.t.trim() : tag, amt: n });
  }
  return { sum: parts.reduce((s, p) => s + p.amt, 0), parts };
}
// 解释差额的备注: 只算「备注」类型写的文字 (车补/介绍费本身不算解释)
function _bsDiffNote(box) {
  if (!box) return '';
  return _bsNoteItems(box).filter(x => !BS_NOTE_KIND_TAG[x.kind] && !BS_REPAY_TAG[x.kind] && x.t.trim()).map(x => x.t.trim()).join('；');
}
function _bsNoteSumLineHtml(box, items) {
  // 有发票金额核对的 (员工工资 / 公司收入): 银行金额核对在上面的自动核对里, 这里只显示附加金额合计
  if (_bsAmtMode(box) && _bsInvItems(box).some(it => String(it.inv || '').trim())) {
    const ex = _bsExtras(box);
    return ex.parts.length ? `附加金额（车补/介绍费/其他）合计 <b>${money(ex.sum)}</b>，已加进上面的应付合计` : '';
  }
  if (items.length < 2 && !items.some(x => x.amt.trim())) return '';
  const sum = items.reduce((s, x) => s + (parseFloat(x.amt) || 0), 0);
  const bank = Math.abs(Number(box.amount) || 0);
  const ok = Math.abs(sum - bank) < 0.005;
  return `备注金额合计 <b>${money(sum)}</b> / 交易金额 ${money(bank)}` +
    (ok ? ' <span style="color:#16a34a">✓ 对上</span>' : ` <span style="color:#dc2626">差 ${money(Math.abs(bank - sum))}</span>`);
}
function _bsNoteItemsHtml(box) {
  const items = _bsNoteItems(box);
  if (box.payee === BS_PAYEE_CASH) return _bsCashItemsHtml(box, items);
  const ok = _bsNoteSatisfied(box);
  const multi = items.length > 1;
  const repay = _bsIsRepay(box);
  // 还款: 可以把一条备注改成 本金 / 融资费用 (改了就移到上面的还款框里)
  const kindsFor = it => BS_NOTE_KINDS.concat(BS_REPAY_KINDS.filter(([k]) => repay || it.kind === k));
  const rows = items.map((it, i) => repay && BS_REPAY_TAG[it.kind] ? '' : `<div class="bs-note-item" style="display:flex;gap:.3rem;align-items:center;margin-bottom:.3rem">
      <select title="这条是什么钱：车补 / 介绍费 / 其他金额 会加进应付合计核对银行金额" onchange="bsNoteItemKind(${box.id},${i},this.value)" style="flex:0 0 auto;max-width:96px;box-sizing:border-box;padding:.32rem .2rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.78rem;background:#fff">${kindsFor(it).map(([k, t]) => `<option value="${k}"${k === (BS_NOTE_KIND_TAG[it.kind] || BS_REPAY_TAG[it.kind] ? it.kind : '') ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <input type="text" class="bs-bx-note" placeholder="${esc(BS_NOTE_KIND_TAG[it.kind] ? (it.kind === 'other' ? '其他金额：写清楚是什么钱' : BS_NOTE_KIND_TAG[it.kind] + '（说明可选）') : i === 0 ? _bsNoteHint(box) : '原因 / 备注')}" value="${esc(it.t)}" oninput="bsNoteItemField(${box.id},${i},'t',this.value)" style="flex:1;min-width:0;box-sizing:border-box;padding:.32rem .4rem;border:1px solid ${ok ? 'var(--gray-200)' : '#dc2626'};border-radius:6px;font-size:.82rem;${ok ? '' : 'background:#fff5f5'}">
      <span style="color:#94a3b8;font-size:.82rem">$</span>
      <input type="number" step="0.01" placeholder="金额" value="${esc(it.amt)}" oninput="bsNoteItemField(${box.id},${i},'amt',this.value)" style="width:90px;box-sizing:border-box;padding:.32rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem">
      ${multi ? `<button onclick="bsNoteItemDel(${box.id},${i})" title="删除这条备注" style="background:none;border:none;color:#dc2626;cursor:pointer;font-size:.9rem;padding:0 .15rem">✕</button>` : ''}
    </div>`).join('');
  return `<div class="bs-note-items" style="margin-bottom:.4rem">${rows}
      <div style="display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;font-size:.75rem">
        <span onclick="bsNoteItemAdd(${box.id})" style="cursor:pointer;color:#2563eb;font-weight:600">＋ 再加一条（备注 / 车补 / 介绍费 / 其他）</span>
        <span class="bs-note-sum" style="color:var(--gray-500)">${_bsNoteSumLineHtml(box, items)}</span>
      </div>
    </div>`;
}
// ── 💵 取现金: 每一笔 先选公司 → 填员工姓名 → 选这家公司的 Invoice (带出账期 / 金额), 可写柜号 ──
// 数据来自 /plaid/cash-invoices (最近 200 天的发票 + 每张的工人工资 + 卸柜发票的柜号), 打开取现金标注时加载一次
let _bsCashIdx = null, _bsCashIdxP = null;
const _bsCashKey = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9一-鿿]+/g, '');
function _bsEnsureCashIdx() {
  if (_bsCashIdx || _bsCashIdxP) return;
  _bsCashIdxP = annApi('/plaid/cash-invoices').then(r => {
    _bsCashIdx = { invoices: (r && r.invoices) || [], containers: (r && r.containers) || [] };
  }).catch(() => { _bsCashIdx = { invoices: [], containers: [] }; })
    .finally(() => { _bsCashIdxP = null; if (typeof _bsRenderBoxPanel === 'function') _bsRenderBoxPanel(); });
}
function _bsCashPeriod(ps, pe) {
  const f = d => d ? d.slice(5).replace('-', '/') : '';
  return ps || pe ? `(${f(ps)}-${f(pe)})` : '';
}
const _bsCashCoInvs = co => ((_bsCashIdx && _bsCashIdx.invoices) || []).filter(x => co && _bsCashKey(x.co) === _bsCashKey(co));
const _bsCashFindInv = inv => ((_bsCashIdx && _bsCashIdx.invoices) || []).find(x => x.inv.toUpperCase() === String(inv || '').trim().toUpperCase());
// 姓名 (可多个, 逗号隔开) 在这张发票上的工资合计; 一个都对不上返回 0
function _bsCashWorkerAmt(x, who) {
  const names = String(who || '').split(/[,，、]/).map(_bsCashKey).filter(Boolean);
  if (!x || !names.length) return 0;
  return (x.workers || []).filter(w => names.includes(_bsCashKey(w.name))).reduce((s, w) => s + (Number(w.amt) || 0), 0);
}
// 每一笔的类型: 员工工资 (公司 / 姓名 / Invoice / 账期) · 柜号 · 公关费 · 只写备注; 不管哪种都必须填金额
const BS_CASH_KINDS = [['wage', '👷 员工工资'], ['ctr', '📦 柜号'], ['pr', '🤝 公关费'], ['neal', '🙋 帮 Neal 代收'], ['note', '📝 备注']];
const BS_CASH_KIND_TAG = { pr: '公关费', neal: '帮 Neal 代收' };
function _bsCashKind(it) {
  if (BS_CASH_KINDS.some(([k]) => k === it.kind)) return it.kind;
  if (it.co || it.who || it.inv) return 'wage';
  if (it.ctr) return 'ctr';
  return String(it.t || '').trim() ? 'note' : 'wage';
}
const _bsCashFilled = it => !!(String(it.t || '').trim() || it.co || it.who || it.inv || it.ctr || !!BS_CASH_KIND_TAG[it.kind] || String(it.amt || '').trim());
// 取现金缺什么: 每一笔都要有金额; 一笔都没写算缺明细
function _bsCashMissing(box) {
  const items = _bsNoteItems(box).filter(_bsCashFilled);
  if (!items.length) return ['明细'];
  return items.some(it => !(parseFloat(it.amt) > 0 || parseFloat(it.amt) < 0)) ? ['金额'] : [];
}
function _bsCashRowHtml(box, it, i, multi) {
  const inp = 'box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.8rem';
  const kind = _bsCashKind(it);
  const noAmt = _bsCashFilled(it) && !(parseFloat(it.amt) > 0 || parseFloat(it.amt) < 0);
  const invs = _bsCashCoInvs(it.co);
  const invPh = it.co ? (invs.length ? `Invoice number（${it.co} 有 ${invs.length} 张，可选）` : 'Invoice number') : 'Invoice number（先选公司）';
  const ctrInp = w => `<input type="text" list="bsCashCtr" placeholder="📦 柜号" value="${esc(it.ctr)}" onchange="bsCashCtr(${box.id},${i},this.value)" style="${w};${inp}">`;
  const fields = (withCtr) => `
    <select onchange="bsCashCo(${box.id},${i},this.value)" style="width:100%;margin-bottom:.25rem;${inp};background:#fff">${_bsCompanyOptions(it.co)}</select>
    <input type="text" placeholder="员工姓名（多个用逗号隔开）" value="${esc(it.who)}" onchange="bsCashWho(${box.id},${i},this.value)" style="width:100%;margin-bottom:.25rem;${inp}">
    <input type="text" list="bsCashInv-${box.id}-${i}" placeholder="${esc(invPh)}" value="${esc(it.inv)}" onchange="bsCashInv(${box.id},${i},this.value)" style="width:100%;margin-bottom:.25rem;${inp}">
    <datalist id="bsCashInv-${box.id}-${i}">${invs.map(x => `<option value="${esc(x.inv)}">${esc(`${x.ps} ~ ${x.pe} · $${Number(x.total || 0).toFixed(2)}`)}</option>`).join('')}</datalist>
    <div style="display:flex;gap:.3rem;margin-bottom:.25rem">
      <input type="date" title="账期开始" value="${esc(it.ps)}" onchange="bsNoteItemField(${box.id},${i},'ps',this.value)" style="flex:1;min-width:0;${inp}">
      <input type="date" title="账期结束" value="${esc(it.pe)}" onchange="bsNoteItemField(${box.id},${i},'pe',this.value)" style="flex:1;min-width:0;${inp}">
      ${withCtr ? ctrInp('flex:1;min-width:0') : ''}
    </div>`;
  const body = kind === 'wage' ? fields(true)
    : kind === 'ctr' ? `<div style="margin-bottom:.25rem">${ctrInp('width:100%')}</div>` + fields(false)
    : '';
  const notePh = kind === 'note' ? '备注（写清楚这笔钱干什么）' : kind === 'pr' ? '公关费：给谁 / 干什么（可选）' : kind === 'neal' ? '帮 Neal 代收：什么钱 / 谁给的（可选）' : '备注（可选）';
  return `<div class="bs-note-item" style="border:1px solid #fde68a;background:#fffdf5;border-radius:6px;padding:.35rem .4rem;margin-bottom:.35rem">
    <div style="display:flex;gap:.3rem;align-items:center;margin-bottom:.25rem">
      <span style="font-size:.7rem;color:#b45309;font-weight:700;flex:0 0 auto">#${i + 1}</span>
      <select onchange="bsCashKind(${box.id},${i},this.value)" style="flex:1;min-width:0;${inp};background:#fff">${BS_CASH_KINDS.map(([k, t]) => `<option value="${k}"${k === kind ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <span style="color:#94a3b8;font-size:.82rem">$</span>
      <input type="number" step="0.01" placeholder="金额（必填）" title="每一笔都要写金额" value="${esc(it.amt)}" oninput="bsNoteItemField(${box.id},${i},'amt',this.value);this.style.borderColor=this.value?'':'#dc2626';this.style.background=this.value?'':'#fff5f5'" style="width:100px;${inp}${noAmt ? ';border-color:#dc2626;background:#fff5f5' : ''}">
      ${multi ? `<button onclick="bsNoteItemDel(${box.id},${i})" title="删除这一笔" style="background:none;border:none;color:#dc2626;cursor:pointer;font-size:.9rem;padding:0 .15rem">✕</button>` : ''}
    </div>${body}
    <input type="text" class="bs-bx-note" placeholder="${esc(notePh)}" value="${esc(it.t)}" oninput="bsNoteItemField(${box.id},${i},'t',this.value)" style="width:100%;${inp}">
  </div>`;
}
// 换类型: 用不到的栏清掉, 免得拼进备注文字
function bsCashKind(boxId, idx, val) {
  _bsCashUpdate(boxId, idx, it => {
    it.kind = val;
    if (val !== 'wage' && val !== 'ctr') { it.co = ''; it.who = ''; it.inv = ''; it.ps = ''; it.pe = ''; it.ctr = ''; }
  });
}
function _bsCashItemsHtml(box, items) {
  _bsEnsureCashIdx();
  const multi = items.length > 1;
  const ctrs = (_bsCashIdx && _bsCashIdx.containers) || [];
  return `<div class="bs-note-items" style="margin-bottom:.4rem">
      <div style="font-size:.72rem;color:#b45309;margin-bottom:.3rem">💵 取现金：每一笔先选类型 —— 员工工资、柜号（都写公司 / 姓名 / Invoice / 账期）、公关费、帮 Neal 代收，或者只写备注；<b>每一笔都要写金额</b>${_bsCashIdx ? '' : ' · <span style="color:var(--gray-400)">发票加载中…</span>'}</div>
      ${items.map((it, i) => _bsCashRowHtml(box, it, i, multi)).join('')}
      <datalist id="bsCashCtr">${ctrs.map(c => `<option value="${esc(c.ctr)}">${esc(`${c.co} · ${c.inv} · ${c.ps}~${c.pe}`)}</option>`).join('')}</datalist>
      <div style="display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;font-size:.75rem">
        <span onclick="bsNoteItemAdd(${box.id})" style="cursor:pointer;color:#2563eb;font-weight:600">＋ 再加一笔</span>
        <span class="bs-note-sum" style="color:var(--gray-500)">${_bsNoteSumLineHtml(box, items)}</span>
      </div>
    </div>`;
}
function _bsCashUpdate(boxId, idx, fn) {
  const box = _bsBoxList.find(b => b.id === boxId); if (!box) return;
  const items = _bsNoteItems(box);
  if (!items[idx]) return;
  fn(items[idx]);
  _bsNoteItemsSave(box, items);
  _bsRenderBoxPanel();
}
// 选了 Invoice: 账期跟着发票; 金额空着、姓名在发票上找得到 → 填他在这张发票的工资
function _bsCashApplyInv(it) {
  const x = _bsCashFindInv(it.inv);
  if (!x) return;
  it.ps = x.ps || it.ps; it.pe = x.pe || it.pe;
  if (!it.co) it.co = x.co;
  const a = _bsCashWorkerAmt(x, it.who);
  if (!String(it.amt || '').trim() && a > 0) it.amt = a.toFixed(2);
}
// 换公司: 原来的 Invoice 不是这家公司的就清掉
function bsCashCo(boxId, idx, val) {
  _bsCashUpdate(boxId, idx, it => {
    it.co = String(val || '').trim();
    const x = _bsCashFindInv(it.inv);
    if (it.inv && x && _bsCashKey(x.co) !== _bsCashKey(it.co)) { it.inv = ''; it.ps = ''; it.pe = ''; }
  });
}
function bsCashWho(boxId, idx, val) {
  _bsCashUpdate(boxId, idx, it => { it.who = String(val || '').trim(); _bsCashApplyInv(it); });
}
function bsCashInv(boxId, idx, val) {
  _bsCashUpdate(boxId, idx, it => { it.inv = String(val || '').trim(); _bsCashApplyInv(it); });
}
// 柜号: 在卸柜发票里找到就把公司 / Invoice / 账期补上 (已填的不动)
function bsCashCtr(boxId, idx, val) {
  _bsCashUpdate(boxId, idx, it => {
    it.ctr = String(val || '').trim();
    const c = _bsCashIdx && _bsCashIdx.containers.find(y => y.ctr.toUpperCase() === it.ctr.toUpperCase());
    if (c && !it.inv) { it.co = it.co || c.co; it.inv = c.inv; it.ps = it.ps || c.ps; it.pe = it.pe || c.pe; }
  });
}
const _bsNoteSaveTimers = {};
function _bsNoteItemsSave(box, items) {
  box.note_items = items;
  box.note = _bsNoteJoin(items);
  bsRefreshNoteState(box.id);
  const item = document.querySelector(`.bs-box-item[data-id="${box.id}"]`);
  const sumEl = item && item.querySelector('.bs-note-sum');
  if (sumEl) sumEl.innerHTML = _bsNoteSumLineHtml(box, items);
  // 自动核对里的「银行到账 ≠ 发票合计」跟着备注变
  clearTimeout(_bsNoteSaveTimers[box.id]);
  _bsNoteSaveTimers[box.id] = setTimeout(async () => {
    try {
      const r = await annApi(`/plaid/annotations/${box.id}`, { method: 'PUT', body: JSON.stringify({ note: box.note, note_items: JSON.stringify(items) }) });
      if (r && r.ann_status !== undefined) { box.ann_status = r.ann_status; box.ann_by = r.ann_by || box.ann_by; annStatusLineRefresh(box); }
      const s = document.getElementById('bsEdStatus'); if (s) { s.textContent = '已保存 ✓'; setTimeout(() => { if (s.textContent === '已保存 ✓') s.textContent = ''; }, 1200); }
    } catch (e) { showToast('保存失败：' + (e.message || e), 'error'); }
    annRefreshChip(box);
    _bsAnnCheckRun(box.id);
  }, 400);
}
function bsNoteItemField(boxId, idx, key, val) {
  const box = _bsBoxList.find(b => b.id === boxId); if (!box) return;
  const items = _bsNoteItems(box);
  if (!items[idx]) return;
  items[idx][key] = String(val || '');
  _bsNoteItemsSave(box, items);
}
function bsNoteItemKind(boxId, idx, val) {
  const box = _bsBoxList.find(b => b.id === boxId); if (!box) return;
  const items = _bsNoteItems(box);
  if (!items[idx]) return;
  items[idx].kind = BS_NOTE_KIND_TAG[val] || BS_REPAY_TAG[val] ? val : '';
  _bsNoteItemsSave(box, items);
  _bsRenderBoxPanel();
}
function bsNoteItemAdd(boxId) {
  const box = _bsBoxList.find(b => b.id === boxId); if (!box) return;
  const items = _bsNoteItems(box);
  items.push({ t: '', amt: '', kind: '', co: '', who: '', inv: '', ps: '', pe: '', ctr: '' });
  _bsNoteItemsSave(box, items);
  _bsRenderBoxPanel();
}
function bsNoteItemDel(boxId, idx) {
  const box = _bsBoxList.find(b => b.id === boxId); if (!box) return;
  const items = _bsNoteItems(box);
  items.splice(idx, 1);
  if (!items.length) items.push({ t: '', amt: '' });
  _bsNoteItemsSave(box, items);
  _bsRenderBoxPanel();
}
function bsRefreshNoteState(id) {
  const box = _bsBoxList.find(b => b.id === id);
  const item = document.querySelector(`.bs-box-item[data-id="${id}"]`);
  if (!box || !item) return;
  const els = item.querySelectorAll('.bs-bx-note');
  if (!els.length) return;
  const ok = _bsNoteSatisfied(box);
  els.forEach((el, i) => {
    el.style.borderColor = ok ? 'var(--gray-200)' : '#dc2626';
    el.style.background = ok ? '' : '#fff5f5';
    if (i === 0) el.placeholder = _bsNoteHint(box);
  });
}
async function bsUpdateBoxField(id, field, value) {
  const box = _bsBoxList.find(b => b.id === id);
  if (!box) return;
  box[field] = value;
  try {
    const r = await annApi(`/plaid/annotations/${id}`, { method: 'PUT', body: JSON.stringify({ [field]: value }) });
    if (r && r.ann_status !== undefined) { box.ann_status = r.ann_status; box.ann_by = r.ann_by || box.ann_by; annStatusLineRefresh(box); }
    const s = document.getElementById('bsEdStatus'); if (s) { s.textContent = '已保存 ✓'; setTimeout(() => { if (s.textContent === '已保存 ✓') s.textContent = ''; }, 1200); }
  } catch (e) { showToast('保存失败：' + (e.message || e), 'error'); }
  bsRefreshNoteState(id);
  if (field === 'payee' || field === 'purpose' || field === 'pay_portion') { _bsAnnCheckSchedule(id); annRefreshChip(box); }
  if (field === 'direction') {
    const isIn = value === 'in';
    const color = isIn ? '#059669' : '#dc2626';
    const item = document.querySelector(`.bs-box-item[data-id="${id}"]`);
    if (item) item.style.borderLeftColor = color;
    if (item) { const ph = item.querySelector('.bs-bx-payee option[value=""]'); if (ph) ph.textContent = `— 选择${_bsPayeeLabel(value)} —`; }
    if (item) {
      const ps = item.querySelector('.bs-bx-pallet-cust');
      if (ps) ps.innerHTML = _bsPalletCustOptions(ps.value, value);
      const pl = item.querySelector('.bs-pallet-label');
      if (pl) pl.textContent = value === 'in' ? '选择客户（木板卖给谁）' : '选择供应商（木板从谁那买）';
      const il = item.querySelector('.bs-internal-label');
      if (il) il.textContent = value === 'in' ? '选择公司（钱从自己哪家公司转过来）' : '选择公司（转给自己哪家公司）';
    }
    bsUpdateBoxSections(id);
  }
  annRefreshChip(box);
}
const _BS_MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function _bsPad2(n) { return String(n).padStart(2, '0'); }
function _bsParseDateRange(text) {
  const t = String(text || '');
  const iso = t.match(/\d{4}-\d{2}-\d{2}/g);
  if (iso && iso.length >= 2) return { start: iso[0], end: iso[1] };
  const mdy = t.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/g);
  if (mdy && mdy.length >= 2) {
    const conv = s => { const p = s.split('/'); const y = p[2].length === 2 ? '20' + p[2] : p[2]; return `${y}-${_bsPad2(p[0])}-${_bsPad2(p[1])}`; };
    return { start: conv(mdy[0]), end: conv(mdy[1]) };
  }
  const monRe = /([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:\s*,?\s*(\d{4}))?/g;
  const found = []; let m;
  while ((m = monRe.exec(t))) { const mo = _BS_MONTHS[m[1].slice(0, 3).toLowerCase()]; if (mo) found.push({ mo, day: parseInt(m[2], 10), year: m[3] ? parseInt(m[3], 10) : null }); }
  if (found.length >= 2) {
    let year = null; found.forEach(f => { if (f.year) year = f.year; });
    if (!year) { const y = t.match(/\b(20\d{2})\b/); year = y ? parseInt(y[1], 10) : null; }
    if (year) {
      const mk = f => `${f.year || year}-${_bsPad2(f.mo)}-${_bsPad2(f.day)}`;
      return { start: mk(found[0]), end: mk(found[1]) };
    }
  }
  return null;
}
function _bsInvItems(box) {
  let a = box.inv_items;
  if (typeof a === 'string') { try { a = JSON.parse(a || '[]'); } catch (e) { a = []; } }
  if (!Array.isArray(a)) a = [];
  a = a.map(x => ({ inv: String((x && x.inv) || ''), ps: String((x && x.ps) || ''), pe: String((x && x.pe) || ''), amt: String((x && x.amt) || ''), co: String((x && x.co) || ''), who: String((x && x.who) || '') }));
  if (!a.length) a = [{ inv: box.invoice_number || '', ps: box.period_start || '', pe: box.period_end || '', amt: '' }];
  return a;
}
function _bsInvSumLineHtml(box, items) {
  if (items.length <= 1) return '';
  const sum = items.reduce((s, it) => s + (parseFloat(it.amt) || 0), 0);
  const boxAmt = Number(box.amount) || 0;
  const match = !boxAmt || !sum || Math.abs(sum - boxAmt) < 0.01;
  return `<span style="color:${match ? '#059669' : '#dc2626'}">各张金额合计 $${sum.toFixed(2)}${boxAmt ? `（这笔支出 $${boxAmt.toFixed(2)}${Math.abs(sum - boxAmt) < 0.01 ? ' ✓' : sum ? '，不一致 ⚠' : ''}）` : ''}</span>`;
}
// ── 🚚 卡车费: 「Invoice number」手输入卡车单号 (不再下拉), 自动核对 公司/账期/金额 ──
// 卡车单数据来自 /plaid/truck-invoices (Bintique 卡车订单 + 手动添加的卡车费用), 点号码看明细卡片时用
let _bsTruckInvs = null, _bsTruckInvsP = null;
function _bsTruckInvsLoad() {
  if (_bsTruckInvs || _bsTruckInvsP) return _bsTruckInvsP;
  _bsTruckInvsP = annApi('/plaid/truck-invoices').then(r => { _bsTruckInvs = (r && r.rows) || []; })
    .catch(() => { _bsTruckInvs = []; }).then(() => { _bsTruckInvsP = null; _bsTruckDlRefresh(); });
  return _bsTruckInvsP;
}
const _BS_TRUCK_INV_TITLE = '手输入卡车单号 / 对方发票号，自动核对公司、账期、金额';
// 换了付给谁 / 卡车公司 (面板不重画): 发票号输入框的提示跟着改
function _bsTruckDlRefresh() {
  const box = _bsBoxList.find(b => b.id === _annOpenId);
  if (!box) return;
  const item = document.querySelector(`.bs-box-item[data-id="${box.id}"]`);
  if (!item) return;
  const isTruck = _bsPayeeKind(box) === 'truck';
  // 卡车费不再挂卡车单下拉: 手输入卡车单号 / 对方发票号, 自动核对 公司/账期/金额
  item.querySelectorAll('.bs-bx-inv').forEach(el => {
    el.removeAttribute('list');
    if (isTruck) { el.placeholder = _bsTruckInvPh(box); el.title = _BS_TRUCK_INV_TITLE; }
    else if (el.title === _BS_TRUCK_INV_TITLE) { el.placeholder = 'Invoice number'; el.title = ''; }
  });
}
function _bsTruckInvPh(box) {
  const co = _bsTruckParse(box.payee);
  return co ? '卡车单号 / Invoice（手输入，自动核对金额）' : '卡车单号 / Invoice（先选公司）';
}
// ── 👷 员工工资: 公司 + 员工 + 它的发票 放在一起 ──
// 每家公司一块: 选公司、填在这家干活的员工姓名、下面放这家公司的发票 (可以几张)。
// 一个人给几家公司干活 / 一笔付几个人几张账单, 就加几块。每张发票存它属于哪家公司
// (co) 和算谁的工资 (who); 整笔的「付给」(payee) 由各块的公司、姓名汇总出来。
// 老数据发票上没存公司/姓名的, 按整笔的公司/姓名显示。
function _bsEmpItems(box) {
  const items = _bsInvItems(box);
  // 只有老数据 (没有一张发票存了公司 / 姓名) 才按整笔的补; 新加的空白公司块不能被补成第一家
  const cos = _bsEmpCos(box.payee), names = _bsEmpNames(box.payee).join(', ');
  if (cos.length && items.every(it => !it.co)) items.forEach(it => { it.co = cos[0]; });
  if (names && items.every(it => !it.who)) items.forEach(it => { it.who = names; });
  return items;
}
// 连续、同公司同姓名的发票算一块 (存的时候同一块的发票总是挨着放)
function _bsEmpBlocks(items) {
  const blocks = [];
  items.forEach((it, i) => {
    const last = blocks[blocks.length - 1];
    if (last && last.co === it.co && last.who === it.who) last.idx.push(i);
    else blocks.push({ co: it.co, who: it.who, idx: [i] });
  });
  return blocks;
}
function _bsEmpSyncPayee(box, items) {
  const cos = [...new Set(items.map(it => String(it.co || '').trim()).filter(Boolean))];
  const seen = new Set(), names = [];
  items.forEach(it => String(it.who || '').split(/[,，、;；]/).map(s => s.trim()).filter(Boolean).forEach(n => {
    const k = _bsCashKey(n); if (k && !seen.has(k)) { seen.add(k); names.push(n); }
  }));
  const payee = _bsEmpJoin(cos.join(BS_EMP_CO_SEP), names.join(', '));
  if (payee !== box.payee) bsUpdateBoxField(box.id, 'payee', payee);
}
function _bsEmpSave(box, items, rerender) {
  _bsInvItemsSave(box, items);
  _bsEmpSyncPayee(box, items);
  if (rerender) _bsRenderBoxPanel();
}
function bsEmpBlockSet(boxId, b, key, val) {
  const box = _bsBoxList.find(x => x.id === boxId); if (!box) return;
  const items = _bsEmpItems(box);
  const blk = _bsEmpBlocks(items)[b]; if (!blk) return;
  blk.idx.forEach(i => { items[i][key] = String(val || '').trim(); });
  _bsEmpSave(box, items, key === 'co');
}
function bsEmpBlockInvAdd(boxId, b) {
  const box = _bsBoxList.find(x => x.id === boxId); if (!box) return;
  const items = _bsEmpItems(box);
  const blk = _bsEmpBlocks(items)[b]; if (!blk) return;
  items.splice(blk.idx[blk.idx.length - 1] + 1, 0, { inv: '', ps: '', pe: '', amt: '', co: blk.co, who: blk.who });
  _bsEmpSave(box, items, true);
}
function bsEmpBlockAdd(boxId) {
  const box = _bsBoxList.find(x => x.id === boxId); if (!box) return;
  const items = _bsEmpItems(box);
  const blocks = _bsEmpBlocks(items);
  const last = blocks[blocks.length - 1];
  if (last && !last.co) { showToast('先给上面这块选好公司，再新加一个公司', 'error'); return; }
  // 默认同一个人 (一个人给几家公司干活最常见), 不对可以改
  items.push({ inv: '', ps: '', pe: '', amt: '', co: '', who: (blocks[0] && blocks[0].who) || '' });
  _bsEmpSave(box, items, true);
}
function bsEmpBlockDel(boxId, b) {
  const box = _bsBoxList.find(x => x.id === boxId); if (!box) return;
  let items = _bsEmpItems(box);
  const blk = _bsEmpBlocks(items)[b]; if (!blk) return;
  if (!confirm(`去掉「${blk.co || '这家公司'}」和它下面的 ${blk.idx.length} 张发票？`)) return;
  items = items.filter((_, i) => !blk.idx.includes(i));
  if (!items.length) items.push({ inv: '', ps: '', pe: '', amt: '', co: '', who: '' });
  _bsEmpSave(box, items, true);
}
function _bsEmpBlocksHtml(box) {
  const items = _bsEmpItems(box);
  const blocks = _bsEmpBlocks(items);
  const inp = 'padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff';
  const html = blocks.map((blk, b) => `
    <div class="bs-emp-block" style="border:1px solid #86efac;border-left:3px solid #059669;border-radius:8px;padding:.4rem .45rem;background:#fff;margin-bottom:.45rem">
      <div style="display:flex;gap:.3rem;align-items:center;margin-bottom:.3rem">
        <span style="flex:0 0 auto;font-size:.72rem;color:#047857;font-weight:700">🏢 ${blocks.length > 1 ? '公司 ' + (b + 1) : '公司'}</span>
        <select class="bs-bx-emp-co" onchange="bsEmpBlockSet(${box.id},${b},'co',this.value)" style="flex:1;min-width:0;${inp};${blk.co ? '' : 'border-color:#dc2626'}">${_bsCompanyOptions(blk.co)}</select>
        ${blocks.length > 1 ? `<a onclick="bsEmpBlockDel(${box.id},${b})" title="去掉这家公司和它的发票" style="flex:0 0 auto;color:#dc2626;cursor:pointer;font-weight:700;padding:0 .2rem">✕</a>` : ''}
      </div>
      <input type="text" class="bs-bx-emp-name" placeholder="在这家公司干活的员工姓名（多个用逗号隔开）" value="${esc(blk.who)}" onchange="bsEmpBlockSet(${box.id},${b},'who',this.value)" style="width:100%;box-sizing:border-box;${inp};margin-bottom:.35rem">
      <div class="bs-emp-pick"></div>
      ${blk.idx.map(i => _bsInvRowHtml(box, items[i], i, items.length > 1, blk.idx.length > 1)).join('')}
      <button type="button" onclick="bsEmpBlockInvAdd(${box.id},${b})" style="font-size:.72rem;padding:.15rem .5rem;border:1px dashed #059669;background:#f0fdf4;color:#047857;border-radius:6px;cursor:pointer">＋ 这家公司再加一张发票</button>
    </div>`).join('');
  return html
    + `<div class="bs-inv-sum" style="font-size:.72rem;margin-bottom:.25rem">${_bsInvSumLineHtml(box, items)}</div>`
    + `<button type="button" onclick="bsEmpBlockAdd(${box.id})" style="font-size:.74rem;padding:.2rem .6rem;border:1px dashed #059669;background:#f0fdf4;color:#047857;border-radius:6px;cursor:pointer;font-weight:600">＋ 新加一个公司（和它的发票）</button>`
    + `<div class="bs-ann-check" style="font-size:.72rem;line-height:1.55;margin-top:.35rem"></div>`;
}
// ── 📦 Bintique 弃货: 列出清货账单直接勾, 不用手输发票号 ──
// 收入列销售发票、支出列采购发票。勾上 = 存进 inv_items (co = 客户), 清货账单页签按发票号认这笔收付款
let _bsLiqBills = null, _bsLiqErr = '', _bsLiqAt = 0, _bsLiqP = null;
function _bsLiqLoad() {
  if (_bsLiqP || (_bsLiqBills && Date.now() - _bsLiqAt < 60 * 1000)) return;
  _bsLiqP = annApi('/plaid/liquidation-bills?fresh=1').then(r => {
    _bsLiqBills = (r && r.rows) || [];
    _bsLiqErr = !r.configured ? '还没接通 Liquidation' : (r.sync_error || '');
  }).catch(e => { _bsLiqBills = _bsLiqBills || []; _bsLiqErr = (e && e.message) || '加载失败'; }).then(() => {
    _bsLiqAt = Date.now(); _bsLiqP = null;
    const box = _bsBoxList.find(b => b.id === _annOpenId);
    const el = document.querySelector('#annBody .bs-liq-list');
    if (box && el) el.innerHTML = _bsLiqListHtml(box);
  });
}
function bsLiqReload() { _bsLiqAt = 0; _bsLiqLoad(); }
function _bsLiqItems(box) { return _bsInvItems(box).filter(it => it.inv.trim()); }
function _bsLiqListHtml(box) {
  const key = s => String(s || '').trim().toUpperCase();
  const items = _bsLiqItems(box), picked = new Set(items.map(it => key(it.inv)));
  const all = _bsLiqBills || [];
  const rows = all.filter(r => r.direction === (box.direction === 'in' ? 'in' : 'out'));
  // 已经勾过、但列表里没有的 (那边关了显示 / 换类型前手填的号) 照样列出来, 可以取消
  const shown = new Set(rows.map(r => key(r.invoice_number)));
  const extra = items.filter(it => !shown.has(key(it.inv))).map(it => ({ invoice_number: it.inv.trim(), customer: it.co, amount: parseFloat(it.amt) || 0, date: '', missing: !!_bsLiqBills }));
  const line = r => {
    const k = key(r.invoice_number), on = picked.has(k);
    const used = _bsBoxList.filter(b => b.id !== box.id && b.direction === box.direction && _bsInvItems(b).some(it => key(it.inv) === k));
    return `<label style="display:flex;gap:.4rem;align-items:flex-start;padding:.3rem .4rem;border:1px solid ${on ? '#059669' : 'var(--gray-200)'};border-radius:6px;background:${on ? '#ecfdf5' : '#fff'};margin-bottom:.25rem;cursor:pointer;font-size:.8rem">
      <input type="checkbox" data-num="${esc(r.invoice_number)}"${on ? ' checked' : ''} onchange="bsLiqToggle(${box.id},this.dataset.num,this.checked)" style="margin-top:.15rem">
      <span style="flex:1;min-width:0"><b>${esc(r.invoice_number)}</b>${r.customer ? ' · ' + esc(r.customer) : ''}
        ${r.date ? `<span style="color:var(--gray-400);font-size:.72rem"> ${esc(r.date)}</span>` : ''}
        ${r.missing ? '<div style="color:#dc2626;font-size:.7rem">清货账单列表里没有这张</div>' : ''}
        ${used.length ? `<div style="color:#b45309;font-size:.7rem">已被别的交易关联：${used.map(b => `${esc(String(b.txn_date || '').slice(5) || '?')} ${money(Math.abs(Number(b.amount) || 0))}`).join('、')}</div>` : ''}</span>
      <b style="flex:0 0 auto">${money(r.amount)}</b></label>`;
  };
  const err = _bsLiqErr ? `<div style="color:#b45309;font-size:.72rem;margin-bottom:.25rem">⚠️ ${esc(_bsLiqErr)}</div>` : '';
  const empty = !_bsLiqBills ? '<div style="color:var(--gray-400);font-size:.76rem">账单加载中…</div>'
    : !rows.length ? `<div style="color:var(--gray-500);font-size:.76rem">没有${box.direction === 'in' ? '销售' : '采购'}账单。在 Liquidation 的发票上勾「Prime 会计显示」后，点下面「刷新账单」。</div>` : '';
  return err + extra.concat(rows).map(line).join('') + empty;
}
function _bsLiqHtml(box) {
  _bsLiqLoad();
  return `<div class="bs-liq-list" style="max-height:260px;overflow:auto">${_bsLiqListHtml(box)}</div>`
    + `<button type="button" onclick="bsLiqReload()" style="font-size:.72rem;padding:.15rem .5rem;border:1px dashed #059669;background:#f0fdf4;color:#047857;border-radius:6px;cursor:pointer;margin-top:.2rem">🔄 刷新账单</button>`
    + `<div class="bs-ann-check" style="font-size:.72rem;line-height:1.55;margin-top:.35rem"></div>`;
}
function bsLiqToggle(boxId, num, on) {
  const box = _bsBoxList.find(b => b.id === boxId); if (!box) return;
  const key = s => String(s || '').trim().toUpperCase();
  const items = _bsLiqItems(box).filter(it => key(it.inv) !== key(num));
  const r = (_bsLiqBills || []).find(x => key(x.invoice_number) === key(num));
  if (on) items.push({ inv: num, ps: '', pe: '', amt: r && r.amount ? r.amount.toFixed(2) : '', co: (r && r.customer) || '', who: '' });
  _bsInvItemsSave(box, items);
  const payee = BS_LIQ_PREFIX + [...new Set(items.map(it => it.co).filter(Boolean))].join('、');
  if (payee !== box.payee) bsUpdateBoxField(boxId, 'payee', payee);
  const el = document.querySelector(`.bs-box-item[data-id="${boxId}"] .bs-liq-list`);
  if (el) el.innerHTML = _bsLiqListHtml(box);
  bsRefreshNoteState(boxId);
}
// 一张发票的输入行 (发票号 / 账期 / 金额); showNo = 标 #序号, canDel = 带 ✕
function _bsInvRowHtml(box, it, i, showNo, canDel) {
  const isTruck = _bsPayeeKind(box) === 'truck';
  return `
    <div class="bs-inv-item" style="${showNo ? 'border:1px solid #bbf7d0;border-radius:6px;padding:.35rem .4rem;background:#fff;' : ''}margin-bottom:.3rem">
      <div style="display:flex;gap:.3rem;align-items:center;margin-bottom:.25rem">
        ${showNo ? `<span style="font-size:.7rem;color:#059669;font-weight:700;flex:0 0 auto">#${i + 1}</span>` : ''}
        <input type="text" class="bs-bx-inv" ${isTruck ? `title="${_BS_TRUCK_INV_TITLE}"` : ''} placeholder="${isTruck ? esc(_bsTruckInvPh(box)) : 'Invoice number'}" value="${esc(it.inv)}" onchange="bsInvItemField(${box.id},${i},'inv',this.value)" style="flex:1;min-width:0;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem">
        ${canDel ? `<a onclick="bsInvItemDel(${box.id},${i})" title="删除这张发票" style="flex:0 0 auto;color:#dc2626;cursor:pointer;font-weight:700;padding:0 .2rem">✕</a>` : ''}
      </div>
      <input type="text" class="bs-bx-period" placeholder="账期：可粘贴 2026-03-16 ~ 2026-03-22" value="${(it.ps || it.pe) ? esc((it.ps || '') + ' ~ ' + (it.pe || '')) : ''}" oninput="bsInvItemPeriod(${box.id},${i},this)" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.8rem;margin-bottom:.3rem">
      <div style="display:flex;gap:.3rem">
        <input type="date" class="bs-bx-pstart" title="账期开始" value="${esc(it.ps)}" onchange="bsInvItemField(${box.id},${i},'ps',this.value)" style="flex:1;min-width:0;padding:.3rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.78rem">
        <input type="date" class="bs-bx-pend" title="账期结束" value="${esc(it.pe)}" onchange="bsInvItemField(${box.id},${i},'pe',this.value)" style="flex:1;min-width:0;padding:.3rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.78rem">
        <input type="number" step="0.01" class="bs-bx-inv-amt" placeholder="这张金额" title="这张发票对应的金额" value="${esc(it.amt)}" oninput="bsInvItemField(${box.id},${i},'amt',this.value)" style="flex:0 0 96px;padding:.3rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.78rem">
      </div>
      ${_bsPayeeKind(box) === 'wagereturn' ? '<div class="bs-wr-pick" style="margin-top:.3rem"></div>' : ''}
    </div>`;
}
function _bsInvItemsHtml(box) {
  if (_bsPayeeKind(box) === 'employee' && _bsIsEmp(box.payee)) return _bsEmpBlocksHtml(box);
  if (_bsPayeeKind(box) === 'liq') return _bsLiqHtml(box);
  const items = _bsInvItems(box);
  const many = items.length > 1;
  if (_bsPayeeKind(box) === 'truck') _bsTruckInvsLoad();
  const rows = items.map((it, i) => _bsInvRowHtml(box, it, i, many, many)).join('');
  return rows
    + `<div class="bs-inv-sum" style="font-size:.72rem;margin-bottom:.25rem">${_bsInvSumLineHtml(box, items)}</div>`
    + `<button type="button" onclick="bsInvItemAdd(${box.id})" style="font-size:.74rem;padding:.2rem .6rem;border:1px dashed #059669;background:#f0fdf4;color:#047857;border-radius:6px;cursor:pointer;font-weight:600">＋ 再加一张发票（各自账期/金额）</button>`
    + `<div class="bs-ann-check" style="font-size:.72rem;line-height:1.55;margin-top:.35rem"></div>`;
}
// ── 🤖 发票自动核对: 填的发票号/账期/金额自动和系统里的 invoice 比对 ──
// 只对「收入·付给公司」(核对公司/账期/金额/用途) 与「员工工资」(只核对发票存在与账期)
// 的标注做; 卸柜费/木板钱等对方开来的发票不在本系统, 不核对以免误报。
// 发票号前缀: INV-L-* = Labor 工时发票, INV-C-* = Container 卸柜发票。
let _bsInvCheckCache = {};   // 发票号(大写) → 服务器返回信息
const _bsInvStale = new Set(); // 要重查的发票号: 新结果回来前旧的照用, 不然差额提示会消失、审核闸门会漏
let _bsAnnCheckTimer = null;
function _bsAnnCheckSchedule(boxId) {
  clearTimeout(_bsAnnCheckTimer);
  _bsAnnCheckTimer = setTimeout(() => { _bsAnnCheckRun(boxId).catch(() => {}); }, 350);
}
function _bsAnnCheckMode(box) {
  const k = _bsPayeeKind(box);
  if (k === 'company' && box.direction === 'in') return 'full';
  if (k === 'pallet') return 'full'; // 木板钱: 发票号去 Bintique 账单里核对 (号码/账期/金额/公司)
  if (k === 'liq') return 'full'; // Bintique 弃货: 勾的清货账单, 核对金额
  if (k === 'truck') return 'full'; // 卡车费: 关联卡车单 (卡车费用页签), 核对 公司/账期/金额 + 有没有被别的交易付过
  if (k === 'employee') return 'exist';
  if (k === 'wagereturn') return 'exist'; // 员工工资退回款: 核对系统里有没有这张发票、账期对不对
  return null;
}
async function _bsAnnCheckRun(boxId) {
  const box = _bsBoxList.find(b => b.id === boxId);
  if (!box || box.id !== _annOpenId) return;
  const el = document.querySelector('.bs-ann-check');
  if (!el) return;
  const mode = _bsAnnCheckMode(box);
  const items = _bsInvItems(box).filter(it => String(it.inv || '').trim());
  if (!mode || !items.length) { el.innerHTML = ''; return; }
  const need = [...new Set(items.map(it => it.inv.trim().toUpperCase()))].filter(n => !(n in _bsInvCheckCache) || _bsInvStale.has(n));
  if (need.length) {
    try {
      const r = await annApi('/plaid/invoice-check?nums=' + encodeURIComponent(need.join(',')));
      Object.assign(_bsInvCheckCache, (r && r.invoices) || {});
      need.forEach(n => _bsInvStale.delete(n));
      annRefreshChip(box);   // 列表徽章的金额差 / 公司不符跟着新结果 (抽屉已经关了也要刷)
    } catch (e) { el.innerHTML = '<span style="color:#94a3b8">🤖 自动核对暂不可用</span>'; return; }
  }
  if (box.id !== _annOpenId) return;
  _bsInvAutoFill(box, mode);
  _bsWrPickRender(box);
  _bsEmpPickRender(box);
  el.innerHTML = _bsAnnCheckHtml(box, items, mode);
  _bsAutoSameCompanyNote(box, items);
  // 只认金额的木板客户 (48): 发票金额查回来后才知道对不对得上, 备注框提示和行内徽章跟着刷新
  if (_bsPalletAmountOnly(box)) { bsRefreshNoteState(box.id); annRefreshChip(box); }
}
// 员工工资退回款: 发票号查到后列出这张发票上的每个人和金额, 选一个 → 「这张金额」填上他的工资
function _bsWrPickRender(box) {
  if (_bsPayeeKind(box) !== 'wagereturn') return;
  const items = _bsInvItems(box);
  const wraps = document.querySelectorAll(`.bs-box-item[data-id="${box.id}"] .bs-inv-item`);
  items.forEach((it, i) => {
    const el = wraps[i] && wraps[i].querySelector('.bs-wr-pick');
    if (!el) return;
    const info = _bsInvCheckCache[String(it.inv || '').trim().toUpperCase()];
    const ws = info && info.found && Array.isArray(info.workers) ? info.workers : [];
    if (!ws.length) { el.innerHTML = ''; return; }
    const cur = String(it.who || '').trim();
    const k = _bsCashKey(cur);
    const opts = ws.map(w => `<option value="${esc(w.name)}"${k && _bsCashKey(w.name) === k ? ' selected' : ''}>${esc(w.name)} — ${money(w.amt)}</option>`).join('');
    el.innerHTML = `<select class="bs-bx-wr-who" title="选这笔退回的是发票上哪个人的工资" onchange="bsWrPick(${box.id},${i},this.value)" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid ${cur ? 'var(--gray-200)' : '#f59e0b'};border-radius:6px;font-size:.8rem;background:#fff">
      <option value="">— 选退回的是谁的工资（发票上 ${ws.length} 人）—</option>${opts}</select>`;
  });
}
// 公司员工: 这家公司下面填的发票号查到后, 姓名框下面出一个下拉, 列出发票上的人, 直接选名字
function _bsEmpPickRender(box) {
  if (_bsPayeeKind(box) !== 'employee' || !_bsIsEmp(box.payee)) return;
  const items = _bsEmpItems(box);
  const els = document.querySelectorAll(`.bs-box-item[data-id="${box.id}"] .bs-emp-block`);
  _bsEmpBlocks(items).forEach((blk, b) => {
    const el = els[b] && els[b].querySelector('.bs-emp-pick');
    if (!el) return;
    const ws = new Map();
    blk.idx.forEach(i => {
      const info = _bsInvCheckCache[String(items[i].inv || '').trim().toUpperCase()];
      if (info && info.found && Array.isArray(info.workers)) info.workers.forEach(w => { const k = _bsCashKey(w.name); if (k && !ws.has(k)) ws.set(k, w); });
    });
    if (!ws.size) { el.innerHTML = ''; return; }
    const cur = String(blk.who || '').split(/[,，、;；]/).map(x => _bsCashKey(x.trim())).filter(Boolean);
    const one = cur.length === 1 ? cur[0] : '';
    const opts = [...ws.values()].sort((a, c) => a.name.localeCompare(c.name)).map(w => `<option value="${esc(w.name)}"${one && _bsCashKey(w.name) === one ? ' selected' : ''}>${esc(w.name)} — ${money(w.amt)}</option>`).join('');
    el.innerHTML = `<select class="bs-bx-emp-pick" title="从发票上的人里选" onchange="bsEmpPick(${box.id},${b},this.value)" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid ${cur.length ? 'var(--gray-200)' : '#f59e0b'};border-radius:6px;font-size:.8rem;background:#fff;margin:-.15rem 0 .35rem">
      <option value="">— 从发票上选名字（${ws.size} 人）—</option>${opts}</select>`;
  });
}
function bsEmpPick(boxId, b, name) {
  if (!name) return;
  const els = document.querySelectorAll(`.bs-box-item[data-id="${boxId}"] .bs-emp-block`);
  const inp = els[b] && els[b].querySelector('.bs-bx-emp-name'); if (inp) inp.value = name;
  const sel = els[b] && els[b].querySelector('.bs-bx-emp-pick'); if (sel) sel.style.borderColor = 'var(--gray-200)';
  bsEmpBlockSet(boxId, b, 'who', name);
  _bsAnnCheckSchedule(boxId);   // 选了人 → 他的工资 / 核对结果跟着刷新
}
function bsWrPick(boxId, idx, name) {
  const box = _bsBoxList.find(b => b.id === boxId); if (!box) return;
  const items = _bsInvItems(box); const it = items[idx]; if (!it) return;
  const info = _bsInvCheckCache[String(it.inv || '').trim().toUpperCase()];
  it.who = String(name || '');
  const w = name && info && Array.isArray(info.workers) ? info.workers.find(x => x.name === name) : null;
  it.amt = w ? Number(w.amt).toFixed(2) : '';
  const wrap = document.querySelectorAll(`.bs-box-item[data-id="${boxId}"] .bs-inv-item`)[idx];
  const a = wrap && wrap.querySelector('.bs-bx-inv-amt'); if (a) a.value = it.amt;
  const sel = wrap && wrap.querySelector('.bs-bx-wr-who'); if (sel) sel.style.borderColor = name ? 'var(--gray-200)' : '#f59e0b';
  _bsInvItemsSave(box, items);
  const sumEl = document.querySelector(`.bs-box-item[data-id="${boxId}"] .bs-inv-sum`);
  if (sumEl) sumEl.innerHTML = _bsInvSumLineHtml(box, items);
}
// 发票号在系统里查到了 → 空着的「这张金额」/账期自动填上发票的数 (已填的不动),
// 合计行跟着自动算。只认工资发票的 (exist) 不带金额, 只补账期。
function _bsInvAutoFill(box, mode) {
  const items = _bsInvItems(box);
  const wraps = document.querySelectorAll(`.bs-box-item[data-id="${box.id}"] .bs-inv-item`);
  let changed = false;
  items.forEach((it, i) => {
    const info = _bsInvCheckCache[String(it.inv || '').trim().toUpperCase()];
    if (!info || !info.found) return;
    const w = wraps[i];
    const fillAmt = mode === 'full' ? Number(info.subtotal)
      : _bsAmtMode(box) === 'emp' && box.pay_portion === 'full' ? Number(_bsWorkerWage(box, info, it)) : 0;
    // 正在输入的框 (清空了重打) 不要自动塞回发票金额
    const a = w && w.querySelector('.bs-bx-inv-amt');
    if (!String(it.amt).trim() && fillAmt > 0 && !(a && a === document.activeElement)) {
      it.amt = fillAmt.toFixed(2); changed = true;
      if (a) a.value = it.amt;
    }
    if (!it.ps && !it.pe && info.period_start && info.period_end) {
      it.ps = info.period_start; it.pe = info.period_end; changed = true;
      if (w) {
        const ds = w.querySelector('.bs-bx-pstart'), de = w.querySelector('.bs-bx-pend'), pt = w.querySelector('.bs-bx-period');
        if (ds) ds.value = it.ps; if (de) de.value = it.pe; if (pt) pt.value = it.ps + ' ~ ' + it.pe;
      }
    }
  });
  if (!changed) return;
  _bsInvItemsSave(box, items);
  const sumEl = document.querySelector(`.bs-box-item[data-id="${box.id}"] .bs-inv-sum`);
  if (sumEl) sumEl.innerHTML = _bsInvSumLineHtml(box, items);
}
// ── 同一家公司的两个名字 (发票抬头 vs 标注收款公司) ──
// 命中时公司核对按同一家算 (不报「公司不符」、不拦审核), 备注空着就自动写上
// 说明 —— 客户用两个名字开票/收款的情况 (Wecharmer 收款、发票抬头 Nexware)。
const BS_SAME_COMPANY_GROUPS = [
  { names: ['nexware', 'wecharmer', 'maynmarch'], note: 'Wecharmer、Nexware、Maynmarch是一个公司' },
];
function _bsSameCompany(a, b) {
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const na = norm(a), nb = norm(b);
  if (!na || !nb) return null;
  for (const g of BS_SAME_COMPANY_GROUPS) {
    const ia = g.names.find(n => na.indexOf(n) >= 0);
    const ib = g.names.find(n => nb.indexOf(n) >= 0);
    if (ia && ib && ia !== ib) return g;
  }
  return null;
}
// 命中同名公司组且备注还空着 → 自动把说明写进备注 (审核要看备注解释)
function _bsAutoSameCompanyNote(box, items) {
  if (!box || !box.payee || String(box.note || '').trim()) return;
  for (const it of items || []) {
    const info = _bsInvCheckCache[String(it.inv || '').trim().toUpperCase()];
    if (!info || !info.found || !info.company_name) continue;
    const g = _bsSameCompany(box.payee, info.company_name);
    if (g) {
      const el = document.querySelector(`.bs-box-item[data-id="${box.id}"] .bs-bx-note`);
      if (el && !el.value.trim()) el.value = g.note;
      bsUpdateBoxField(box.id, 'note', g.note);
      showToast('已自动备注：' + g.note, 'success', 4000);
      return;
    }
  }
}
function _bsAnnCheckHtml(box, items, mode) {
  const many = items.length > 1;
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const lines = items.map(it => {
    const num = it.inv.trim().toUpperCase();
    const info = _bsInvCheckCache[num];
    if (!info) return '';
    if (!info.found) return `<div style="color:#dc2626">⚠️ ${esc(num)}：${_bsPayeeKind(box) === 'truck' ? '卡车费用里找不到这张卡车单，本系统和 Bintique 也没有这张发票' : '本系统和 Bintique 里都没有这张发票'}（检查号码有没有打错）</div>`;
    // 发票号可点击 → 本系统发票弹窗看明细; Bintique 账单开新窗口看账单页。
    // 号后面标明数据来源, 金额对不上时一眼能看出比的是哪边的数。
    const srcTag = `<span style="color:#94a3b8;font-size:.66rem;font-weight:400">（${info.source === 'truck' ? (info.truck_source === 'manual' ? '卡车单·手动添加' : '卡车单·Bintique') : info.source === 'bintique' ? 'Bintique账单' : info.source === 'liquidation' ? 'Liquidation清货账单' : '本系统发票'}）</span>`;
    const numHtml = (info.source === 'truck' && !info.doc_url
      ? `<a href="#" onclick="event.preventDefault();annShowTruckInv('${esc(num)}')" title="点击查看这张卡车单" style="color:inherit;font-weight:700;text-decoration:underline">${esc(num)}</a>`
      : (info.source === 'bintique' || info.source === 'truck')
      ? (info.doc_url ? `<a href="${esc(info.doc_url)}" target="_blank" rel="noopener" title="在新窗口打开这张 Bintique 账单" style="color:inherit;font-weight:700;text-decoration:underline">${esc(num)}</a>` : esc(num))
      : info.id ? `<a href="#" onclick="event.preventDefault();annShowInvoice(${info.id})" title="点击查看这张发票的明细" style="color:inherit;font-weight:700;text-decoration:underline">${esc(num)}</a>` : esc(num)) + srcTag;
    const probs = [], oks = [];
    // 账期: 两边都填了才比
    if (it.ps && it.pe && info.period_start && info.period_end) {
      if (it.ps === info.period_start && it.pe === info.period_end) oks.push('账期');
      else probs.push(`账期不符（发票是 ${esc(info.period_start)} ~ ${esc(info.period_end)}）`);
    }
    let paidLine = '';
    if (_bsAmtMode(box) === 'emp') {
      // 填了几个人时, 这张上只算在这张上的人 (各人在各自公司的账单上)
      const allWho = _bsItemNames(box, it).join(', ');
      const hit = _bsWorkerHits(box, info, it);
      const who = hit && hit.found.length ? hit.found.join(', ') : allWho;
      const wage = _bsWorkerWage(box, info, it);
      const filled = parseFloat(it.amt);
      const others = _bsInvPaidOthers(box, num, info);
      if (wage == null) {
        if (allWho && Array.isArray(info.workers)) probs.push(`发票上没有「${esc(allWho)}」（检查姓名或发票号）`);
      } else if (box.pay_portion === 'partial') {
        // 部分付款: 之前已付 + 这笔 和他这张的工资比, 看付清了没有
        oks.push(`${esc(who)} 这张工资 ${money(wage)}`);
        const mine = _bsEmpThisAmt(box, it, info);
        if (mine > 0) {
          const prev = others.reduce((s, o) => s + o.amt, 0);
          const left = Math.round((wage - prev - mine) * 100) / 100;
          const calc = (others.length ? '之前已付 ' + others.map(o => `${money(o.amt)}（${esc(o.date.slice(5) || '?')}）`).join(' + ') + ' + ' : '') + `这笔 ${money(mine)}` + (others.length ? ` = ${money(prev + mine)}` : '');
          paidLine = Math.abs(left) < 0.01
            ? `<div style="color:#059669;font-weight:600;padding-left:1.1rem">💰 ${calc} → ✅ 这张已付清</div>`
            : left > 0
            ? `<div style="color:#b45309;font-weight:600;padding-left:1.1rem">💰 ${calc} → 还差 ${money(left)} 没付</div>`
            : `<div style="color:#dc2626;font-weight:700;padding-left:1.1rem">💰 ${calc} → ⚠️ 多付了 ${money(-left)}（超过这张工资 ${money(wage)}）</div>`;
        }
      } else {
        // 手填的「这张金额」和发票上的工资比; 只有一张发票再拿银行实付(扣掉车补/介绍费/其他)比
        const bad = [];
        if (filled > 0 && Math.abs(filled - wage) >= 0.01) bad.push(`这张金额填了 ${money(filled)}，${esc(who)} 这张工资 ${money(wage)}，差 ${money(Math.abs(filled - wage))}`);
        if (!many) {
          const paid = Math.round((Math.abs(Number(box.amount) || 0) - _bsExtras(box).sum) * 100) / 100;
          if (paid > 0 && Math.abs(paid - wage) >= 0.01) bad.push(`银行实付 ${money(paid)}，${esc(who)} 这张工资 ${money(wage)}，差 ${money(Math.abs(paid - wage))}`);
        }
        if (bad.length) probs.push(...bad);
        else oks.push(`${esc(who)} 工资 ${money(wage)}`);
        if (others.length) probs.push(`这张之前已经付过 ${others.map(o => `${money(o.amt)}（${esc(o.date.slice(5) || '?')}）`).join('、')}，这笔又选了全额，检查是不是重复付了`);
      }
    }
    if (_bsPayeeKind(box) === 'wagereturn' && Array.isArray(info.workers) && info.workers.length) {
      const who = String(it.who || '').trim();
      const wage = who ? _bsWorkerWage(box, info, it) : null;
      if (!who) probs.push('选一下退回的是发票上哪个人的工资');
      else if (wage == null) probs.push(`发票上没有「${esc(who)}」`);
      else {
        oks.push(`${esc(who)} 这张工资 ${money(wage)}`);
        const bank = Math.abs(Number(box.amount) || 0);
        if (!many && bank > 0 && Math.abs(bank - wage) >= 0.01) paidLine = `<div style="color:#b45309;padding-left:1.1rem">银行退回 ${money(bank)}，${esc(who)} 这张工资 ${money(wage)}，${bank > wage ? '多' : '少'} ${money(Math.abs(bank - wage))}</div>`;
        else if (!many && bank > 0) paidLine = `<div style="color:#059669;padding-left:1.1rem">✅ 银行退回 ${money(bank)} = ${esc(who)} 这张工资</div>`;
      }
    }
    if (mode === 'full') {
      // 金额: 手填的「这张金额」和系统发票金额比; 单张发票再拿银行实付(扣掉车补/介绍费/其他)比
      if (info.subtotal) {
        const sub = Number(info.subtotal);
        const filled = parseFloat(it.amt);
        const bad = [];
        if (filled > 0 && Math.abs(filled - sub) >= 0.01) bad.push(`这张金额填了 ${money(filled)}，系统发票是 ${money(sub)}，差 ${money(Math.abs(filled - sub))}`);
        if (!many) {
          const paid = Math.round((Math.abs(Number(box.amount) || 0) - _bsExtras(box).sum) * 100) / 100;
          if (paid > 0 && Math.abs(paid - sub) >= 0.01) bad.push(`银行实付 ${money(paid)}，系统发票是 ${money(sub)}，差 ${money(Math.abs(paid - sub))}`);
        }
        if (bad.length) probs.push(...bad);
        else if (filled > 0 || !many) oks.push('金额');
      }
      // 公司: 标注选的公司要和发票抬头一致 (去空格/大小写比较); 同名公司组
      // (Wecharmer=Nexware) 按同一家算
      if (box.payee && info.company_name) {
        const a = norm(box.payee), b = norm(info.company_name);
        if (a === b || a.includes(b) || b.includes(a)) oks.push('公司');
        else if (_bsSameCompany(box.payee, info.company_name)) oks.push('公司（同一家的两个名字）');
        else probs.push(`公司不符（发票开给 ${esc(info.company_name)}，请在备注里说明原因，否则无法审核通过）`);
      }
      // 用途 vs 前缀: L=Labor 劳务/工时, C=Container 卸柜
      const m = num.match(/^INV-([LC])-/);
      const purpose = String(box.purpose || '');
      if (m && purpose) {
        if (m[1] === 'L' && purpose.indexOf('卸柜') >= 0) probs.push('L 开头是 Labor 工时发票，用途却填了卸柜工资');
        if (m[1] === 'C' && purpose.indexOf('劳务') >= 0) probs.push('C 开头是 Container 卸柜发票，用途却填了劳务工资');
      }
    }
    // 卡车单: 有没有被别的银行交易标注付过 / 卡车费用里已记已付 → 提醒是不是重复付了
    if (info.source === 'truck') {
      const others = (info.payments || []).filter(r => r.id !== box.id && !(box.plaid_txn_id && r.plaid_txn_id === box.plaid_txn_id));
      if (others.length) probs.push(`这张卡车单已经被别的交易标注付过：${others.map(r => `${esc(String(r.txn_date || '').slice(5) || '?')} ${money(Math.abs(Number(r.amount) || 0))}`).join('、')}，检查是不是重复付了`);
      else if (info.truck_paid === 'paid') oks.push('卡车费用里已记已付');
      if (info.approval_status === 'pending') probs.push('这张手动添加的卡车费用还在待审核');
    }
    if (probs.length) return `<div style="color:#dc2626">⚠️ ${numHtml}：${probs.join('；')}</div>` + paidLine;
    return `<div style="color:#059669">✅ ${numHtml}：与系统${info.source === 'truck' ? '卡车单' : '发票'}一致${oks.length ? '（' + oks.join('/') + '）' : ''}</div>` + paidLine;
  }).filter(Boolean);
  if (!lines.length) return '';
  // 银行到账 vs 应付合计 (发票 + 车补/介绍费/其他): 发票本身对得上不代表钱对 ——
  // 银行实际金额和应付合计有差就显眼提示, 分毫不差才给绿勾。
  let bankLine = '';
  const amode = _bsAmtMode(box);
  if (amode) {
    const d = _bsAmtDiff(box);
    const note = _bsDiffNote(box);
    const autoPartial = amode === 'emp' && box.pay_portion === 'partial' && !items.some(it => parseFloat(it.amt) > 0);
    if (d && autoPartial) {
      const ex = _bsExtras(box);
      if (ex.parts.length) bankLine = `<div style="color:#64748b">银行金额 ${money(d.bank)} = 工资 ${money(d.inv)}${ex.parts.map(p => ' + ' + esc(p.label) + ' ' + money(p.amt)).join('')}</div>`;
    } else if (d) {
      const lbl = esc(_bsAmtSumLabel(box, d));
      bankLine = Math.abs(d.diff) < 0.01
        ? `<div style="color:#059669;font-weight:600">✅ 银行金额 ${money(d.bank)} = ${lbl}</div>`
        : note
        ? `<div style="color:#475569;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:2px 8px;margin-top:2px">📝 银行金额 ${money(d.bank)}，${lbl}（${d.diff > 0 ? '多' : '少'} ${money(Math.abs(d.diff))}）<div style="color:#0f4c6b;font-weight:600">已备注：${esc(note)}</div></div>`
        : `<div style="color:#dc2626;font-weight:700;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:2px 8px;margin-top:2px">⚠️ 银行金额 ${money(d.bank)} ≠ ${lbl}，${d.diff > 0 ? '多' : '少'} ${money(Math.abs(d.diff))}<div style="font-weight:400;font-size:.68rem">有车补 / 介绍费 / 其他金额的，在下面加一条选对类型并填金额；其他原因写在「备注」里</div></div>`;
    } else if (amode === 'emp') {
      const why = box.pay_portion === 'partial'
        ? '部分付款付了好几张发票：在每张的「这张金额」填这次付了多少，才能核对'
        : !box.pay_portion ? '先选「全额 / 部分」才能核对银行金额'
        : '发票上找不到这个员工的工资：在「这张金额」手填，才能核对银行金额';
      bankLine = `<div style="color:#b45309">ℹ️ ${why}</div>`;
    }
  }
  return `<div style="color:#64748b">🤖 与系统${_bsPayeeKind(box) === 'truck' ? '卡车单' : '发票'}自动核对：<span style="font-size:.68rem;color:#94a3b8">点发票号看明细</span></div>` + lines.join('') + bankLine;
}
// 手动添加的卡车单没有 Bintique 页面: 点号码弹个小卡片看明细 (公司/日期/金额/付款)
function annShowTruckInv(num) {
  const info = _bsInvCheckCache[String(num || '').trim().toUpperCase()] || {};
  const t = (_bsTruckInvs || []).find(x => String(x.code).toUpperCase() === String(num).toUpperCase()) || {};
  let m = document.getElementById('annInvModal');
  if (!m) {
    m = document.createElement('div');
    m.id = 'annInvModal';
    m.style.cssText = 'display:none;position:fixed;inset:0;z-index:10070;background:rgba(15,23,42,.55);align-items:center;justify-content:center;padding:1rem';
    m.onclick = e => { if (e.target === m) m.style.display = 'none'; };
    document.body.appendChild(m);
  }
  const pays = (info.payments || []).map(r => `<div>${esc(r.txn_date || '')} · ${money(Math.abs(Number(r.amount) || 0))}${r.note ? ' · ' + esc(String(r.note).slice(0, 60)) : ''}</div>`).join('');
  const row = (k, v) => `<tr><td style="color:#64748b;padding:.25rem .6rem .25rem 0;white-space:nowrap;vertical-align:top">${k}</td><td style="padding:.25rem 0">${v}</td></tr>`;
  m.innerHTML = `<div onclick="event.stopPropagation()" style="background:#fff;border-radius:10px;padding:1rem 1.1rem;min-width:280px;max-width:420px;font-size:.82rem">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.5rem"><div style="font-weight:800;color:#0f4c6b">🚚 ${esc(num)}</div>
      <a href="#" onclick="event.preventDefault();document.getElementById('annInvModal').style.display='none'" style="color:#94a3b8;font-size:1.1rem;text-decoration:none">✕</a></div>
    <table style="border-collapse:collapse;width:100%">
      ${row('公司', `<b style="color:#0E7BB8">${esc(info.company_name || t.company || '')}</b>`)}
      ${row('日期', esc((info.period_start || '') + (info.period_end && info.period_end !== info.period_start ? ' ~ ' + info.period_end : '')))}
      ${row('金额', `<b>${money(Number(info.subtotal) || 0)}</b>`)}
      ${row('来源', info.truck_source === 'manual' ? '手动添加的卡车费用' + (info.approval_status === 'pending' ? '（待审核）' : '') : 'Bintique 卡车订单')}
      ${row('卡车费用付款', info.truck_paid === 'paid' ? '<span style="color:#059669">已付</span>' : info.truck_paid === 'partial' ? '部分已付' : '<span style="color:#94a3b8">未记</span>')}
      ${row('银行交易标注', pays || '<span style="color:#94a3b8">—</span>')}
      ${t.note ? row('说明', esc(t.note)) : ''}
    </table></div>`;
  m.style.display = 'flex';
}
// ── 点自动核对里的发票号 → 弹窗看发票明细 (两个宿主页通用, 数据走 /api/acct/invoices/:id) ──
async function annShowInvoice(id) {
  let m = document.getElementById('annInvModal');
  if (!m) {
    m = document.createElement('div');
    m.id = 'annInvModal';
    m.style.cssText = 'display:none;position:fixed;inset:0;z-index:10070;background:rgba(15,23,42,.55);align-items:center;justify-content:center;padding:1rem';
    m.onclick = e => { if (e.target === m) m.style.display = 'none'; };
    document.body.appendChild(m);
  }
  m.innerHTML = '<div style="background:#fff;border-radius:10px;padding:1rem;color:#64748b">加载中…</div>';
  m.style.display = 'flex';
  let inv;
  try { inv = await annApi('/acct/invoices/' + id); }
  catch (e) { m.innerHTML = `<div style="background:#fff;border-radius:10px;padding:1rem;color:#dc2626" onclick="event.stopPropagation()">加载失败：${esc(e.message || e)}</div>`; return; }
  m.innerHTML = _annInvModalHtml(inv);
}
function _annInvModalHtml(inv) {
  const items = Array.isArray(inv.items) ? inv.items : [];
  const profile = inv.profile || {};
  const conts = Array.isArray(profile.container_items) ? profile.container_items : [];
  const isCont = profile.invoice_mode === 'container' && conts.length;
  const th = 'padding:4px 8px;border-bottom:2px solid #29AAE1;font-size:.7rem;color:#0f4c6b;text-align:left;white-space:nowrap';
  const thR = th + ';text-align:right';
  const td = 'padding:4px 8px;border-bottom:1px solid #e2e8f0;font-size:.78rem';
  const tdR = td + ';text-align:right;white-space:nowrap';
  let table, rawSum = 0;
  if (isCont) {
    const cTot = c => Number(c.total != null ? c.total : (Number(c.qty) || 0) * (Number(c.unit_price) || 0)) || 0;
    rawSum = conts.reduce((s, c) => s + cTot(c), 0);
    table = `<table style="width:100%;border-collapse:collapse"><thead><tr><th style="${th}">#</th><th style="${th}">类型</th><th style="${th}">Container</th><th style="${thR}">数量</th><th style="${thR}">单价</th><th style="${thR}">金额</th></tr></thead><tbody>`
      + conts.map((c, i) => `<tr><td style="${td}">${i + 1}</td><td style="${td}">${c.line_type === 'load' ? '装柜' : '卸柜'}</td><td style="${td};font-family:monospace;font-weight:600">${esc(c.container_no || '')}</td><td style="${tdR}">${Number(c.qty) || 0}</td><td style="${tdR}">$${(Number(c.unit_price) || 0).toFixed(2)}</td><td style="${tdR};font-weight:700">$${cTot(c).toFixed(2)}</td></tr>`).join('')
      + '</tbody></table>';
  } else {
    const hasOt = items.some(it => Number(it.otHours) > 0);
    const raw = it => it.total != null ? (Number(it.total) || 0)
      : (Number(it.regHours != null ? it.regHours : it.hours) || 0) * (Number(it.rate) || 0) + (Number(it.otHours) || 0) * (Number(it.otRate) || 0);
    rawSum = items.reduce((s, it) => s + raw(it), 0);
    table = `<table style="width:100%;border-collapse:collapse"><thead><tr><th style="${th}">#</th><th style="${th}">Worker</th><th style="${thR}">Reg</th>${hasOt ? `<th style="${thR}">OT</th>` : ''}<th style="${thR}">Rate</th>${hasOt ? `<th style="${thR}">OT Rate</th>` : ''}<th style="${thR}">金额</th></tr></thead><tbody>`
      + items.map((it, i) => `<tr><td style="${td}">${i + 1}</td><td style="${td}">${esc(it.name || '')}</td><td style="${tdR}">${(Number(it.regHours != null ? it.regHours : it.hours) || 0).toFixed(2)}</td>${hasOt ? `<td style="${tdR}">${(Number(it.otHours) || 0).toFixed(2)}</td>` : ''}<td style="${tdR}">$${(Number(it.rate) || 0).toFixed(2)}</td>${hasOt ? `<td style="${tdR}">$${(Number(it.otRate) || 0).toFixed(2)}</td>` : ''}<td style="${tdR};font-weight:700">$${raw(it).toFixed(2)}</td></tr>`).join('')
      + '</tbody></table>';
  }
  rawSum = Math.round(rawSum * 100) / 100;
  const total = Number(inv.subtotal) || 0;
  const fmtD = d => d ? String(d).slice(0, 10) : '—';
  return `<div style="background:#fff;border-radius:12px;box-shadow:0 12px 48px rgba(0,0,0,.35);width:min(92vw,720px);max-height:90vh;overflow:auto;padding:1rem 1.1rem;color:#1e293b" onclick="event.stopPropagation()">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem;margin-bottom:.5rem">
      <div style="font-weight:800;font-size:.95rem;color:#0f4c6b">🧾 ${esc(inv.invoice_number || '')}</div>
      <button onclick="document.getElementById('annInvModal').style.display='none'" style="border:1px solid #e2e8f0;background:#fff;border-radius:8px;padding:.2rem .7rem;cursor:pointer;font-size:.8rem">✕ 关闭</button>
    </div>
    <div style="font-size:.8rem;line-height:1.7;margin-bottom:.5rem">
      <div><span style="color:#64748b">公司：</span><b style="color:#0E7BB8">${esc(inv.company_name || '')}</b></div>
      <div><span style="color:#64748b">开票日期：</span>${fmtD(inv.invoice_date)}　<span style="color:#64748b">账期：</span>${fmtD(inv.period_start)} ~ ${fmtD(inv.period_end)}</div>
    </div>
    ${table}
    <div style="text-align:right;margin-top:.55rem">
      ${(Math.abs(total - rawSum) > 0.005 && rawSum) ? `<div style="color:#64748b;font-size:.75rem">原始合计 $${rawSum.toFixed(2)}${Number(inv.markup_rate) > 1 ? ` × Markup ${Number(inv.markup_rate).toFixed(2)}` : ''}</div>` : ''}
      <div style="color:#29AAE1;font-weight:800;font-size:1rem">Total Due $${total.toFixed(2)}</div>
    </div>
  </div>`;
}
const _bsInvSaveTimers = {};
async function _bsInvItemsSave(box, items) {
  box.inv_items = items;
  box.invoice_number = items.map(x => String(x.inv || '').trim()).filter(Boolean).join(', ');
  box.period_start = (items[0] && items[0].ps) || '';
  box.period_end = (items[0] && items[0].pe) || '';
  clearTimeout(_bsInvSaveTimers[box.id]);
  _bsInvSaveTimers[box.id] = setTimeout(async () => {
    try {
      const r = await annApi(`/plaid/annotations/${box.id}`, { method: 'PUT', body: JSON.stringify({
        inv_items: JSON.stringify(_bsInvItems(box)), invoice_number: box.invoice_number,
        period_start: box.period_start, period_end: box.period_end,
      }) });
      if (r && r.ann_status !== undefined) { box.ann_status = r.ann_status; box.ann_by = r.ann_by || box.ann_by; annStatusLineRefresh(box); }
      const s = document.getElementById('bsEdStatus'); if (s) { s.textContent = '已保存 ✓'; setTimeout(() => { if (s.textContent === '已保存 ✓') s.textContent = ''; }, 1200); }
    } catch (e) { showToast('保存失败：' + (e.message || e), 'error'); }
    bsRefreshNoteState(box.id);
    annRefreshChip(box);
    _bsAnnCheckSchedule(box.id);
  }, 250);
}
function bsInvItemField(boxId, idx, key, val) {
  const box = _bsBoxList.find(b => b.id === boxId); if (!box) return;
  const items = _bsInvItems(box);
  if (!items[idx]) return;
  items[idx][key] = String(val || '');
  _bsInvItemsSave(box, items);
  const item = document.querySelector(`.bs-box-item[data-id="${boxId}"]`);
  const sumEl = item && item.querySelector('.bs-inv-sum');
  if (sumEl) sumEl.innerHTML = _bsInvSumLineHtml(box, items);
}
function bsInvItemPeriod(boxId, idx, el) {
  const rng = _bsParseDateRange(el.value);
  if (!rng) return;
  const wrap = el.closest('.bs-inv-item');
  if (wrap) {
    const ds = wrap.querySelector('.bs-bx-pstart'), de = wrap.querySelector('.bs-bx-pend');
    if (ds) ds.value = rng.start;
    if (de) de.value = rng.end;
  }
  const box = _bsBoxList.find(b => b.id === boxId); if (!box) return;
  const items = _bsInvItems(box); if (!items[idx]) return;
  items[idx].ps = rng.start; items[idx].pe = rng.end;
  _bsInvItemsSave(box, items);
}
function bsInvItemAdd(boxId) {
  const box = _bsBoxList.find(b => b.id === boxId); if (!box) return;
  const items = _bsInvItems(box);
  items.push({ inv: '', ps: '', pe: '', amt: '' });
  box.inv_items = items;
  _bsInvItemsSave(box, items);
  _bsRenderBoxPanel();
}
function bsInvItemDel(boxId, idx) {
  const box = _bsBoxList.find(b => b.id === boxId); if (!box) return;
  const items = _bsInvItems(box);
  items.splice(idx, 1);
  box.inv_items = items;
  _bsInvItemsSave(box, items);
  _bsRenderBoxPanel();
}
function _bsIsPdfUrl(u) { return /\.pdf(\?|#|$)/i.test(String(u || '')); }
function bsOpenAttachment(url) {
  return fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } })
    .then(r => r.ok ? r.blob() : Promise.reject(new Error('打开失败')))
    .then(blob => {
      if (_bsIsPdfUrl(url) || blob.type === 'application/pdf') {
        const pdf = blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
        showFileLightbox(URL.createObjectURL(pdf));
      } else {
        showImgLightbox(URL.createObjectURL(blob));
      }
    })
    .catch(e => showToast('打开失败：' + (e.message || e), 'error'));
}
function bsPhotoFallback(img, url) {
  img.onerror = null;
  const d = document.createElement('div');
  d.title = '查看文件'; d.onclick = () => bsOpenAttachment(url);
  d.style.cssText = img.style.cssText + ';background:#f8fafc;display:flex;align-items:center;justify-content:center';
  d.textContent = '📄';
  img.replaceWith(d);
}
function _bsPhotoThumbInner(u, s) {
  if (_bsIsPdfUrl(u)) {
    return `<div onclick="bsOpenAttachment('${esc(u)}')" title="查看 PDF" style="width:${s}px;height:${s}px;border-radius:6px;border:1px solid var(--gray-200);cursor:pointer;background:#f8fafc;display:flex;flex-direction:column;align-items:center;justify-content:center;box-sizing:border-box"><span style="font-size:${Math.round(s * 0.42)}px;line-height:1">📄</span><span style="font-size:8px;color:var(--gray-500);letter-spacing:.5px">PDF</span></div>`;
  }
  return `<img src="${esc(u)}" onclick="bsOpenAttachment('${esc(u)}')" onerror="bsPhotoFallback(this,'${esc(u)}')" style="width:${s}px;height:${s}px;object-fit:cover;border-radius:6px;border:1px solid var(--gray-200);cursor:pointer;box-sizing:border-box">`;
}
function bsPhotoDragOver(e, el) { e.preventDefault(); e.stopPropagation(); el.style.background = '#eff6ff'; el.style.borderColor = '#2563eb'; }
function bsPhotoDragLeave(e, el) { e.preventDefault(); e.stopPropagation(); el.style.background = ''; el.style.borderColor = 'var(--gray-300)'; }
function bsPhotoDrop(e, id, el) {
  e.preventDefault(); e.stopPropagation();
  el.style.background = ''; el.style.borderColor = 'var(--gray-300)';
  const files = Array.from((e.dataTransfer && e.dataTransfer.files) || [])
    .filter(f => f && (/^image\//.test(f.type) || f.type === 'application/pdf' || /\.(jpe?g|png|heic|webp|gif|pdf)$/i.test(f.name || '')));
  if (files.length) bsBoxUploadPhotos(id, files);
}
async function bsBoxUploadPhotos(id, files) {
  if (!files || !files.length) return;
  const box = _bsBoxList.find(b => b.id === id); if (!box) return;
  const fd = new FormData();
  Array.from(files).forEach(f => fd.append('photos', f));
  try {
    const res = await fetch(API + `/plaid/annotations/${id}/photos`, { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN }, body: fd });
    const r = await res.json();
    if (!r.success) throw new Error(r.error || '上传失败');
    box.photos_urls = r.photos_urls || [];
    if (r.ann_status) { box.ann_status = r.ann_status; annRefreshChip(box); }
    _bsRenderBoxPanel();
    showToast('照片已上传 ✓');
  } catch (e) { showToast('上传失败：' + (e.message || e), 'error'); }
}
async function bsBoxDeletePhoto(id, url) {
  if (!await showConfirm('删除这张照片？')) return;
  const box = _bsBoxList.find(b => b.id === id); if (!box) return;
  try {
    const r = await annApi(`/plaid/annotations/${id}/photos`, { method: 'DELETE', body: JSON.stringify({ photo: url }) });
    if (r && r.error) throw new Error(r.error);
    box.photos_urls = r.photos_urls || [];
    if (r.ann_status) { box.ann_status = r.ann_status; annRefreshChip(box); }
    _bsRenderBoxPanel();
  } catch (e) { showToast('删除失败：' + (e.message || e), 'error'); }
}
async function annDeleteBox(id) {
  if (!await showConfirm('删除这条标注？照片记录会一并删除。')) return;
  const box = _bsBoxList.find(b => b.id === id); if (!box) return;
  try { await annApi(`/plaid/annotations/${id}`, { method: 'DELETE' }); }
  catch (e) { showToast('删除失败：' + (e.message || e), 'error'); return; }
  _bsBoxList = _bsBoxList.filter(b => b.id !== id);
  if (box.plaid_txn_id) { delete ANN[box.plaid_txn_id]; annRefreshChip(box); }
  annClose();
}
// 管理员审核通过客服的标注 (银行到账与发票合计有差、或发票抬头和标注选的公司
// 不符, 且没写备注解释的, 不给通过)
async function annApprove(id) {
  const box = _bsBoxList.find(b => b.id === id); if (!box) return;
  if (box.payee === BS_PAYEE_WAGERETURN && !_bsHasInvoiceInfo(box)) {
    showToast('员工工资退回款必须填 Invoice 信息（' + _bsNoteMissing(box).join('、') + '）才能审核通过', 'error');
    return;
  }
  const d = _bsAmtDiff(box);
  if (d && Math.abs(d.diff) >= 0.01 && !_bsDiffNote(box)) {
    showToast('银行金额 ' + money(d.bank) + ' 与' + _bsAmtSumLabel(box, d) + ' 差 ' + money(Math.abs(d.diff)) + '：必须在「原因/备注」里说明差额原因（可附照片）才能审核通过', 'error');
    return;
  }
  const comp = _bsCompanyProbs(box);
  if (comp.length && !String(box.note || '').trim()) {
    showToast('发票 ' + comp[0].num + ' 开给「' + comp[0].company + '」，和标注选的公司不符：必须在「原因/备注」里说明原因（比如两家实为同一公司）才能审核通过', 'error');
    return;
  }
  try {
    await annApi(`/plaid/annotations/${id}/approve`, { method: 'POST', body: '{}' });
    box.ann_status = 'approved';
    annRefreshChip(box);
    _bsRenderBoxPanel();
    if (_pendingOnly) loadTxns();
    showToast('已审核通过 ✓');
  } catch (e) { showToast(e.message || '审核失败', 'error'); }
}
// ↩ 撤回审核: 已审核通过 → 退回待审核
async function annUnapprove(id) {
  const box = _bsBoxList.find(b => b.id === id); if (!box) return;
  if (!await showConfirm('撤回审核？这条标注会退回「待审核」，需要重新审核通过。')) return;
  try {
    const r = await annApi(`/plaid/annotations/${id}/unapprove`, { method: 'POST', body: '{}' });
    if (r && r.error) throw new Error(r.error);
    box.ann_status = 'pending';
    annRefreshChip(box);
    _bsRenderBoxPanel();
    showToast('已撤回审核，退回待审核');
  } catch (e) { showToast(e.message || '撤回失败', 'error'); }
}
// 状态条: 待审核/已审核 提示 (客服每次保存后刷新)
function annStatusLineHtml(box) {
  if (box.ann_status === 'pending') {
    return '<div class="ann-status pending" id="annStatusLine">⏳ ' + esc(box.ann_by || '客服') + ' 提交的标注，待审核'
      + (annCanReview() ? ' <button onclick="annApprove(' + box.id + ')" style="margin-left:6px;border:none;background:#16a34a;color:#fff;border-radius:6px;padding:3px 12px;font-size:.74rem;cursor:pointer;font-weight:700">✅ 审核通过</button>' : '')
      + '</div>';
  }
  if (box.ann_status === 'approved') return '<div class="ann-status approved" id="annStatusLine">✅ 已审核' + (box.ann_by ? '（' + esc(box.ann_by) + ' 标注）' : '')
    + (annCanReview() ? ' <button onclick="annUnapprove(' + box.id + ')" style="margin-left:6px;border:1px solid #fcd34d;background:#fffbeb;color:#b45309;border-radius:6px;padding:3px 12px;font-size:.74rem;cursor:pointer;font-weight:700">↩ 撤回审核</button>' : '')
    + '</div>';
  // 管理员自己标的 (ann_status 空): 也可以审核通过, 标成已审核
  const _ne = v => { const x = Array.isArray(v) ? v.length : String(v || '').trim(); return !!x && x !== '[]'; };
  if (annCanReview() && [box.note, box.payee, box.purpose, box.category, box.invoice_number, box.photos_urls, box.links, box.inv_items].some(_ne)) {
    return '<div class="ann-status" id="annStatusLine" style="background:#f8fafc;border:1px solid #cbd5e1;color:#475569">○ 未审核' + (box.ann_by ? '（' + esc(box.ann_by) + ' 标注）' : '')
      + ' <button onclick="annApprove(' + box.id + ')" style="margin-left:6px;border:none;background:#16a34a;color:#fff;border-radius:6px;padding:3px 12px;font-size:.74rem;cursor:pointer;font-weight:700">✅ 审核通过</button>'
      + '</div>';
  }
  return '<div id="annStatusLine" style="display:none"></div>';
}
function annStatusLineRefresh(box) {
  const el = document.getElementById('annStatusLine');
  if (!el || !box || box.id !== _annOpenId) return;
  el.outerHTML = annStatusLineHtml(box);
}

// ── 抽屉里渲染当前打开的标注（表单结构与 admin.html 的 box 卡片一致）──
// 💸 Gusto 工资关联: 这笔银行转账在会计对账「Gusto 工资」页签被挂到哪笔工资付款
// （谁 / 工资日 / 金额 / 方式 / 审核状态）。只读展示, 挂账与审核都在那边操作。
let GUSTO_LINKS = {};
function _bsGustoLinkHtml(txnId) {
  const list = txnId ? GUSTO_LINKS[txnId] : null;
  if (!list || !list.length) return '';
  const rows = list.map(g => `<div>👷 <b>${esc(g.contractor_name || '')}</b>${g.wage_type === 'W2' ? ' <span style="font-size:.68rem;color:#1e40af;background:#dbeafe;border-radius:5px;padding:0 4px">W-2</span>' : ''} · 工资日 ${esc(g.date || '')} · <b>${money(g.wage_total)}</b>${g.payment_method ? ' · ' + esc(g.payment_method) : ''} ${g.link_status === 'pending' ? '<span style="color:#b45309;font-weight:700">（关联待审核）</span>' : '<span style="color:#166534">（关联已审核）</span>'}${g.link_by ? `<span style="color:var(--gray-400)"> · ${esc(g.link_by)} 挂账</span>` : ''}</div>`).join('');
  return `<div style="background:#f5f3ff;border:1px dashed #ddd6fe;border-radius:6px;padding:.35rem .5rem;margin-bottom:.35rem;font-size:.76rem;line-height:1.7">
    <div style="color:#5b21b6;font-weight:700">💸 Gusto 工资关联 <span style="font-weight:400;color:var(--gray-400)">（在会计对账「Gusto 工资」页签维护）</span></div>${rows}</div>`;
}
function _bsRenderBoxPanel() {
  const panel = document.getElementById('annBody');
  if (!panel) return;
  const box = _bsBoxList.find(b => b.id === _annOpenId);
  if (!box) { panel.innerHTML = ''; return; }
  const isIn = box.direction === 'in';
  const color = isIn ? '#059669' : '#dc2626';
  panel.innerHTML = annStatusLineHtml(box)
    + _bsGustoLinkHtml(box.plaid_txn_id)
    + `<div class="bs-box-item" data-id="${box.id}" style="border:1px solid var(--gray-200);border-left:3px solid ${color};border-radius:8px;padding:.5rem .55rem;margin-bottom:.5rem">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:.35rem">
        <span style="font-weight:700;font-size:.82rem;color:${color}">🧾 标注（付给公司 / 金额 / 收支）</span>
        ${ROLE === 'admin' ? `<button onclick="annDeleteBox(${box.id})" title="删除" style="border:none;background:#fef2f2;color:#b91c1c;border-radius:4px;cursor:pointer;font-size:.8rem;padding:.1rem .45rem">🗑 删除</button>` : ''}
      </div>
      <div style="display:flex;gap:.3rem;margin-bottom:.35rem">
        <select class="bs-bx-dir" disabled title="收支方向由银行交易金额决定，不可修改" style="flex:0 0 auto;padding:.3rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.8rem;background:var(--gray-100);color:var(--gray-600);cursor:not-allowed">
          <option value="out"${!isIn ? ' selected' : ''}>支出</option>
          <option value="in"${isIn ? ' selected' : ''}>收入</option>
        </select>
        <input type="date" class="bs-bx-date" value="${esc(box.txn_date || '')}" onchange="bsUpdateBoxField(${box.id},'txn_date',this.value);bsValidateBoxDates(${box.id})" style="flex:1;padding:.3rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.78rem">
      </div>
      ${_bsLinksHtml(box)}
      <div class="bs-date-err" style="color:#dc2626;font-size:.72rem;margin:-.1rem 0 .3rem;min-height:0"></div>
      <select class="bs-bx-payee" onchange="bsPayeeSelChange(${box.id},this)" style="width:100%;padding:.32rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;margin-bottom:.35rem;background:#fff">${_bsPayeeOptions(_bsIsEmp(box.payee) ? BS_PAYEE_EMP : (_bsIsPallet(box.payee) ? BS_PAYEE_PALLET : _bsIsLiq(box.payee) ? BS_PAYEE_LIQ : (_bsIsCheck(box.payee) ? (_bsCheckParse(box.payee).type === 'wd' ? BS_PAYEE_CHECK_WD : BS_PAYEE_CHECK_DEP) : (_bsIsTruck(box.payee) ? BS_PAYEE_TRUCK : (_bsIsInternal(box.payee) ? BS_PAYEE_INTERNAL : (_bsIsUnload(box.payee) ? BS_PAYEE_UNLOAD : (_bsIsRent(box.payee) ? BS_PAYEE_RENT : (_bsIsInsur(box.payee) ? BS_PAYEE_INSUR : (_bsIsFx(box.payee) ? BS_PAYEE_FX : (_bsIsWhdep(box.payee) ? BS_PAYEE_WHDEP : (_bsIsReferral(box.payee) ? BS_PAYEE_REFERRAL : (_bsIsWageBonus(box.payee) ? BS_PAYEE_WAGEBONUS : (_bsIsCollect(box.payee) ? BS_PAYEE_COLLECT : (_bsIsCnStaff(box.payee) ? BS_PAYEE_CNSTAFF : (_bsIsK401(box.payee) ? BS_PAYEE_K401 : (_bsIsLoan(box.payee) ? _bsLoanSentinel(box.payee) : (box.payee || '')))))))))))))))), box.direction)}</select>
      <div class="bs-pallet-wrap" style="display:${_bsIsPallet(box.payee) ? '' : 'none'};background:#fefce8;border:1px dashed #fde68a;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div class="bs-pallet-label" style="font-size:.72rem;color:#92400e;margin-bottom:.25rem">${box.direction === 'in' ? '选择客户（木板卖给谁）' : '选择供应商（木板从谁那买）'}</div>
        <select class="bs-bx-pallet-cust" onchange="bsPalletUpdate(${box.id},this)" style="width:100%;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">${_bsPalletCustOptions(_bsPalletParse(box.payee), box.direction)}</select>
      </div>
      <div class="bs-check-wrap" style="display:${_bsIsCheck(box.payee) ? '' : 'none'};background:#eff6ff;border:1px dashed #bfdbfe;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#1d4ed8;margin-bottom:.25rem">选择对方（可多选）</div>
        <div class="bs-check-list">${_bsCheckPartyCheckboxes(box)}</div>
      </div>
      <div class="bs-truck-wrap" style="display:${_bsIsTruck(box.payee) ? '' : 'none'};background:#f1f5f9;border:1px dashed #cbd5e1;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#475569;margin-bottom:.25rem">选择公司</div>
        <select class="bs-bx-truck-co" onchange="bsTruckUpdate(${box.id},this)" style="width:100%;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">${_bsTruckCoOptions(_bsTruckParse(box.payee))}</select>
      </div>
      <div class="bs-internal-wrap" style="display:${_bsIsInternal(box.payee) ? '' : 'none'};background:#eef2ff;border:1px dashed #c7d2fe;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div class="bs-internal-label" style="font-size:.72rem;color:#4338ca;margin-bottom:.25rem">${box.direction === 'in' ? '选择公司（钱从自己哪家公司转过来）' : '选择公司（转给自己哪家公司）'}</div>
        <select class="bs-bx-internal-co" onchange="bsInternalUpdate(${box.id},this)" style="width:100%;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">${_bsInternalCoOptions(_bsInternalParse(box.payee))}</select>
      </div>
      <div class="bs-unload-wrap" style="display:${_bsIsUnload(box.payee) ? '' : 'none'};background:#ecfeff;border:1px dashed #a5f3fc;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#0e7490;margin-bottom:.25rem">卸柜账单付给哪个公司</div>
        <input class="bs-bx-unload-co" list="bsUnloadCoList-${box.id}" value="${esc(_bsUnloadParse(box.payee))}" onchange="bsUnloadUpdate(${box.id},this)" placeholder="公司名（可打字或从列表选）" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">
        <datalist id="bsUnloadCoList-${box.id}">${(_bsCompanies || []).map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      </div>
      <div class="bs-insur-wrap" style="display:${_bsIsInsur(box.payee) ? '' : 'none'};background:#f0fdfa;border:1px dashed #99f6e4;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#0f766e;margin-bottom:.25rem">选择保险公司</div>
        <input class="bs-bx-insur-co" list="bsInsurCoList-${box.id}" value="${esc(_bsInsurParse(box.payee))}" onchange="bsInsurUpdate(${box.id},this)" placeholder="保险公司名（可打字或从列表选）" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">
        <datalist id="bsInsurCoList-${box.id}">${BS_INSUR_COMPANIES.map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      </div>
      <div class="bs-fx-wrap" style="display:${_bsIsFx(box.payee) ? '' : 'none'};background:#fefce8;border:1px dashed #fde047;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#a16207;margin-bottom:.25rem">选择对方（和谁换汇）</div>
        <select class="bs-bx-fx-name" onchange="bsFxUpdate(${box.id},this)" style="width:100%;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">${_bsFxNameOptions(_bsFxParse(box.payee))}</select>
      </div>
      <div class="bs-rent-wrap" style="display:${_bsIsRent(box.payee) ? '' : 'none'};background:#fdf4ff;border:1px dashed #e9d5ff;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#7e22ce;margin-bottom:.25rem">选择公司（房东）</div>
        <select class="bs-bx-rent-co" onchange="bsRentUpdate(${box.id},this)" style="width:100%;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">${_bsRentCoOptions(_bsRentParse(box.payee))}</select>
      </div>
      <div class="bs-whdep-wrap" style="display:${_bsIsWhdep(box.payee) ? '' : 'none'};background:#ecfeff;border:1px dashed #a5f3fc;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#0e7490;margin-bottom:.25rem">选择仓库（押金付给哪个仓库）</div>
        <select class="bs-bx-whdep-co" onchange="bsWhdepUpdate(${box.id},this)" style="width:100%;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">${_bsWhdepCoOptions(_bsWhdepParse(box.payee))}</select>
      </div>
      <div class="bs-referral-wrap" style="display:${_bsIsReferral(box.payee) ? '' : 'none'};background:#fdf2f8;border:1px dashed #fbcfe8;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#be185d;margin-bottom:.25rem">推荐人姓名（推荐费付给谁）</div>
        <input type="text" class="bs-bx-referral-name" list="bsReferrerList" value="${esc(_bsReferralParse(box.payee))}" onchange="bsReferralUpdate(${box.id},this)" placeholder="推荐人姓名（可打字或从列表选）" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">
      </div>
      <div class="bs-wagebonus-wrap" style="display:${_bsIsWageBonus(box.payee) ? '' : 'none'};background:#fefce8;border:1px dashed #fde047;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#a16207;margin-bottom:.25rem">奖励发给谁（姓名，多个用逗号隔开）</div>
        <input type="text" class="bs-bx-wagebonus-name" value="${esc(_bsWageBonusParse(box.payee))}" onchange="bsWageBonusUpdate(${box.id},this)" placeholder="姓名（多个用逗号隔开）" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">
      </div>
      <div class="bs-collect-wrap" style="display:${_bsIsCollect(box.payee) ? '' : 'none'};background:#f0f9ff;border:1px dashed #bae6fd;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#0369a1;margin-bottom:.25rem">帮谁代收的（选代收的人）</div>
        <select class="bs-bx-collect-name" onchange="bsCollectUpdate(${box.id},this)" style="width:100%;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">${_bsCollectNameOptions(_bsCollectParse(box.payee))}</select>
      </div>
      <div class="bs-cnstaff-wrap" style="display:${_bsIsCnStaff(box.payee) ? '' : 'none'};background:#fef2f2;border:1px dashed #fecaca;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#b91c1c;margin-bottom:.25rem">国内员工工资发给谁（选员工）</div>
        <select class="bs-bx-cnstaff-name" onchange="bsCnStaffUpdate(${box.id},this)" style="width:100%;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;margin-bottom:.3rem;background:#fff">${_bsCnStaffNameOptions(_bsCnStaffParse(box.payee))}</select>
        <div style="font-size:.7rem;color:var(--gray-500);margin-bottom:.15rem">员工名单（会计可以自己加人 / 删人）</div>
        <div class="bs-cnstaff-list">${_bsCnStaffListHtml(box.id)}</div>
      </div>
      <div class="bs-k401-wrap" style="display:${_bsIsK401(box.payee) ? '' : 'none'};background:#eef2ff;border:1px dashed #c7d2fe;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#4338ca;margin-bottom:.25rem">401K 是谁的（可以勾几个人；加过的名字会一直保留，下次直接勾）</div>
        <div class="bs-k401-list">${_bsK401ListHtml(box)}</div>
        <div style="display:flex;gap:.3rem">
          <input type="text" class="bs-bx-k401-new" placeholder="新名字（多个用逗号隔开）" onkeydown="if(event.key==='Enter'&&!event.isComposing){event.preventDefault();bsK401Add(${box.id})}" style="flex:1;min-width:0;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">
          <button type="button" onclick="bsK401Add(${box.id})" style="flex:0 0 auto;border:1px solid #6366f1;background:#6366f1;color:#fff;border-radius:6px;font-size:.78rem;padding:.2rem .7rem;cursor:pointer">＋ 添加</button>
        </div>
      </div>
      <div class="bs-loan-wrap" style="display:${_bsIsLoan(box.payee) ? '' : 'none'};background:#f0fdf4;border:1px dashed #bbf7d0;border-radius:6px;padding:.4rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#15803d;margin-bottom:.25rem">公司可选（也可以不选），再填人名</div>
        <select class="bs-bx-loan-co" onchange="bsLoanUpdate(${box.id},this)" style="width:100%;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.8rem;margin-bottom:.3rem;background:#fff">${_bsLoanCoOptions(_bsLoanParse(box.payee).co)}</select>
        <input type="text" class="bs-bx-loan-name" placeholder="人名" value="${esc(_bsLoanParse(box.payee).name)}" onchange="bsLoanUpdate(${box.id},this)" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:#fff">
        ${_bsIsRepay(box) ? _bsRepaySplitHtml(box) : ''}
      </div>
      <div class="bs-fee-wrap" style="display:${box.payee === BS_PAYEE_BANKFEE ? '' : 'none'};background:#fffbeb;border:1px dashed #fde68a;border-radius:6px;padding:.45rem .5rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#92400e;margin-bottom:.3rem">银行费用类型</div>
        <input type="text" class="bs-bx-fee" list="bsFeeList" placeholder="如：服务费 / 支票费" value="${esc(box.payee === BS_PAYEE_BANKFEE ? (box.purpose || '') : '')}" onchange="bsUpdateBoxField(${box.id},'purpose',this.value)" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem">
      </div>
      <div class="bs-office-wrap" style="display:${box.payee === BS_PAYEE_OFFICE ? '' : 'none'};background:#f0f9ff;border:1px dashed #bae6fd;border-radius:6px;padding:.45rem .5rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#0369a1;margin-bottom:.3rem">办公费用分类</div>
        <input type="text" class="bs-bx-office" list="bsOfficeList" placeholder="如：Claude (Anthropic) / ChatGPT (OpenAI)" value="${esc(box.payee === BS_PAYEE_OFFICE ? (box.purpose || '') : '')}" onchange="bsUpdateBoxField(${box.id},'purpose',this.value)" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem">
      </div>
      <div class="bs-compfee-wrap" style="display:${box.payee === BS_PAYEE_COMPFEE ? '' : 'none'};background:#faf5ff;border:1px dashed #e9d5ff;border-radius:6px;padding:.45rem .5rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#7e22ce;margin-bottom:.3rem">公司相关费用分类</div>
        <input type="text" class="bs-bx-compfee" list="bsCompFeeList" placeholder="如：税务 Tax / 成立费 Incorporation" value="${esc(box.payee === BS_PAYEE_COMPFEE ? (box.purpose || '') : '')}" onchange="bsUpdateBoxField(${box.id},'purpose',this.value)" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem">
      </div>
      <div class="bs-meal-wrap" style="display:${box.payee === BS_PAYEE_MEAL ? '' : 'none'};background:#fff7ed;border:1px dashed #fed7aa;border-radius:6px;padding:.45rem .5rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#c2410c;margin-bottom:.3rem">餐饮支出分类</div>
        <input type="text" class="bs-bx-meal" list="bsMealList" placeholder="如：员工餐 Staff Meal / 招待客户 Client Meal" value="${esc(box.payee === BS_PAYEE_MEAL ? (box.purpose || '') : '')}" onchange="bsUpdateBoxField(${box.id},'purpose',this.value)" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem">
      </div>
      <div class="bs-acct-wrap" style="display:${box.payee === BS_PAYEE_ACCT ? '' : 'none'};background:#ecfdf5;border:1px dashed #a7f3d0;border-radius:6px;padding:.45rem .5rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#047857;margin-bottom:.3rem">会计费用分类</div>
        <input type="text" class="bs-bx-acct" list="bsAcctList" placeholder="如：记账 Bookkeeping / 报税 Tax Filing" value="${esc(box.payee === BS_PAYEE_ACCT ? (box.purpose || '') : '')}" onchange="bsUpdateBoxField(${box.id},'purpose',this.value)" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem">
      </div>
      <div class="bs-personal-wrap" style="display:${_bsPayeeKind(box) === 'personal' ? '' : 'none'};background:#eff6ff;border:1px dashed #bfdbfe;border-radius:6px;padding:.45rem .5rem;margin-bottom:.35rem">
        <div style="font-size:.72rem;color:#1d4ed8;margin-bottom:.3rem">类别（拿回家）</div>
        <input type="text" class="bs-bx-cat" list="bsPersonalCatList" placeholder="换汇 / 自己工资 / 公司转账" value="${esc(_bsPayeeKind(box) === 'personal' ? (box.purpose || '') : '')}" onchange="bsUpdateBoxField(${box.id},'purpose',this.value)" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem">
      </div>
      <div class="bs-income-wrap" style="display:${_bsWantsInvoice(box) ? '' : 'none'};background:#f0fdf4;border:1px dashed #bbf7d0;border-radius:6px;padding:.45rem .5rem;margin-bottom:.35rem">
        <div class="bs-income-title" style="font-size:.72rem;color:#059669;margin-bottom:.3rem">${_bsIsEmp(box.payee) ? '公司 / 员工 / Invoice（每家公司下面放它的发票；给几家公司干活就加几家）' : _bsIsLiq(box.payee) ? '清货账单（勾这笔钱对应的账单，可以勾几张）' : 'Invoice / 账期'}</div>
        <div class="bs-portion-row" style="display:${_bsPayeeKind(box) === 'employee' ? '' : 'none'};margin-bottom:.3rem">
          <select class="bs-bx-portion" onchange="bsUpdateBoxField(${box.id},'pay_portion',this.value);bsRecolorPortion(this)" style="width:100%;padding:.3rem .4rem;border:1px solid ${box.pay_portion ? 'var(--gray-200)' : '#dc2626'};border-radius:6px;font-size:.82rem;${box.pay_portion ? 'background:#fff' : 'background:#fff5f5'}">
            <option value="">— 全额 / 部分（必选）—</option>
            <option value="full"${box.pay_portion === 'full' ? ' selected' : ''}>全额 Full</option>
            <option value="partial"${box.pay_portion === 'partial' ? ' selected' : ''}>部分 Partial</option>
          </select>
        </div>
        <div class="bs-purpose-row" style="display:${(isIn && _bsPayeeKind(box) === 'company') ? '' : 'none'}">
          <select class="bs-bx-purpose" onchange="bsPurposeSelChange(${box.id},this)" style="width:100%;box-sizing:border-box;padding:.3rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;margin-bottom:.3rem;background:#fff">${_bsPurposeOptions(box.purpose)}</select>
        </div>
        ${_bsInvItemsHtml(box)}
      </div>
      <div style="display:flex;align-items:center;gap:.3rem;margin-bottom:.35rem">
        <span style="color:#94a3b8;font-size:.82rem">$</span>
        <input type="number" class="bs-bx-amt" value="${box.amount || 0}" readonly title="金额来自银行同步的交易，不可修改" style="flex:1;padding:.32rem .4rem;border:1px solid var(--gray-200);border-radius:6px;font-size:.82rem;background:var(--gray-100);color:var(--gray-600);cursor:not-allowed">
        <span class="hint" style="flex:0 0 auto">银行同步，不可改</span>
      </div>
      ${_bsNoteItemsHtml(box)}
      <div class="bs-bx-photozone" ondragover="bsPhotoDragOver(event,this)" ondragleave="bsPhotoDragLeave(event,this)" ondrop="bsPhotoDrop(event,${box.id},this)" style="border:1px dashed var(--gray-300);border-radius:6px;padding:.4rem .5rem;transition:background .15s,border-color .15s">
        <div style="display:flex;align-items:center;gap:.5rem;margin-bottom:.3rem;flex-wrap:wrap">
          <span style="font-size:.75rem;color:var(--gray-500)">📷 照片${(box.photos_urls && box.photos_urls.length) ? ' (' + box.photos_urls.length + ')' : ''}</span>
          <label style="cursor:pointer;font-size:.75rem;color:#2563eb;font-weight:600">＋ 加照片<input type="file" accept="image/*,application/pdf" multiple style="display:none" onchange="bsBoxUploadPhotos(${box.id}, this.files)"></label>
          <span style="font-size:.72rem;color:var(--gray-400)">· 或把图片拖到这里</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:.3rem">${(box.photos_urls || []).map(u => `<div style="position:relative;width:46px;height:46px">${_bsPhotoThumbInner(u, 46)}<button onclick="bsBoxDeletePhoto(${box.id},'${esc(u)}')" title="删除照片" style="position:absolute;top:-6px;right:-6px;background:rgba(15,23,42,.85);color:#fff;border:none;border-radius:999px;width:17px;height:17px;font-size:10px;line-height:17px;cursor:pointer;padding:0">×</button></div>`).join('')}</div>
      </div>
    </div>`
    + '<datalist id="bsFeeList">' + BS_FEE_TYPES.map(f => `<option value="${esc(f)}"></option>`).join('') + '</datalist>'
    + '<datalist id="bsOfficeList">' + BS_OFFICE_TYPES.map(f => `<option value="${esc(f)}"></option>`).join('') + '</datalist>'
    + '<datalist id="bsCompFeeList">' + BS_COMPFEE_TYPES.map(f => `<option value="${esc(f)}"></option>`).join('') + '</datalist>'
    + '<datalist id="bsMealList">' + BS_MEAL_TYPES.map(f => `<option value="${esc(f)}"></option>`).join('') + '</datalist>'
    + '<datalist id="bsAcctList">' + BS_ACCT_TYPES.map(f => `<option value="${esc(f)}"></option>`).join('') + '</datalist>'
    + '<datalist id="bsPersonalCatList">' + BS_PERSONAL_CATS.map(c => `<option value="${esc(c)}"></option>`).join('') + '</datalist>'
    + '<datalist id="bsReferrerList">' + (_bsReferrers || []).map(n => `<option value="${esc(n)}"></option>`).join('') + '</datalist>';
  bsValidateBoxDates(box.id);
  _bsAnnCheckSchedule(box.id);
}

// ── 银行到账 vs 发票合计 (行内徽章与审核闸门共用) ──
// 返回 {bank, sum, diff}; 金额取不齐 (发票没查到又没填金额) 时返回 null。
// 各张填的金额优先, 没填的用系统发票金额 (_bsInvCheckCache 里查到的)。
// 员工工资也核对: 发票上这个员工的工资 (全额) 或各张填的金额 (部分付款);
// 应付合计 = 发票金额 + 备注里的 车补 / 介绍费 / 其他金额。
// 返回 {bank, inv, extras, sum, diff} (sum = 应付合计)。
function _bsAmtMode(box) {
  const m = _bsAnnCheckMode(box);
  if (m === 'full') return 'full';
  if (m === 'exist' && _bsPayeeKind(box) === 'employee') return 'emp';
  return null;
}
// 员工在这张发票上的工资; 查不到 (发票没查回来 / 名字不在发票上) 返回 null
// 填了几个人: 每个人各自去发票上找, 在这张上的人工资加起来 (几个人在不同公司 /
// 不同账单上干活时, 每张只算在这张上的人)
function _bsEmpKeys(payee) { return [...new Set(_bsEmpNames(payee).map(_bsCashKey).filter(Boolean))]; }
// 这张发票算谁: 发票填在哪家公司下面, 就用那家公司填的员工姓名; 老数据没分公司的用整笔的姓名
function _bsItemNames(box, it) {
  const w = it && String(it.who || '').trim();
  return w ? w.split(/[,，、;；]/).map(s => s.trim()).filter(Boolean) : _bsEmpNames(box.payee);
}
function _bsWorkerHits(box, info, it) {
  if (!info || !info.found || !Array.isArray(info.workers)) return null;
  const names = _bsItemNames(box, it);
  if (!names.length) return null;
  const found = [], missing = [];
  let wage = 0;
  for (const n of names) {
    const k = _bsCashKey(n);
    const hits = k ? info.workers.filter(w => _bsCashKey(w.name) === k) : [];
    if (hits.length) { found.push(n); wage += hits.reduce((s, w) => s + (Number(w.amt) || 0), 0); }
    else missing.push(n);
  }
  return { found, missing, wage: Math.round(wage * 100) / 100 };
}
function _bsWorkerWage(box, info, it) {
  const h = _bsWorkerHits(box, info, it);
  return h && h.found.length ? h.wage : null;
}
// 这张发票按系统算应付多少 (没填「这张金额」时用): 公司收入 = 发票金额; 员工全额 = 他在发票上的工资; 员工部分付款 = 算不出 (要手填)
function _bsInvExpected(box, it, amode) {
  const info = _bsInvCheckCache[String(it.inv || '').trim().toUpperCase()];
  if (amode === 'full') return (info && info.found && Number(info.subtotal)) || 0;
  if (box.pay_portion === 'partial') return _bsEmpPartialAuto(box);
  return _bsWorkerWage(box, info, it) || 0;
}
// 部分付款只有一张发票: 这次付在这张发票上的 = 银行金额 − 车补/介绍费/其他 (不用手填);
// 好几张发票的算不出分到哪张, 要在各张填金额
function _bsEmpPartialAuto(box) {
  if (_bsInvItems(box).filter(it => String(it.inv || '').trim()).length !== 1) return 0;
  return Math.max(0, Math.round((Math.abs(Number(box.amount) || 0) - _bsExtras(box).sum) * 100) / 100);
}
// 这笔交易付在这张发票上的金额: 填了用填的, 没填按 全额=发票上工资 / 部分=自动算
function _bsEmpThisAmt(box, it, info) {
  const a = parseFloat(it.amt);
  if (a > 0) return a;
  return box.pay_portion === 'partial' ? _bsEmpPartialAuto(box) : (_bsWorkerWage(box, info, it) || 0);
}
// 别的交易里付给这个员工、这张发票的钱 [{date, amt}] (银行员工工资标注 + 取现金), 不含这一笔;
// 银行直连和 PDF 框出的同一笔按 日期+金额 只算一次
function _bsInvPaidOthers(box, num, info) {
  if (!info || !Array.isArray(info.payments)) return [];
  const N = String(num || '').trim().toUpperCase();
  const self = _bsInvItems(box).find(x => String(x.inv || '').trim().toUpperCase() === N);
  const keys = [...new Set(_bsItemNames(box, self).map(_bsCashKey).filter(Boolean))];
  if (!keys.length) return [];
  const out = [], seen = new Set();
  const key = (d, a) => (d || '') + '|' + a.toFixed(2);
  if (self) { const a = _bsEmpThisAmt(box, self, info); if (a > 0) seen.add(key(box.txn_date, a)); }
  const add = (d, a) => { if (!(a > 0) || seen.has(key(d, a))) return; seen.add(key(d, a)); out.push({ date: d || '', amt: a }); };
  for (const r of info.payments) {
    if (r.id === box.id || (box.plaid_txn_id && r.plaid_txn_id === box.plaid_txn_id)) continue;
    if (_bsIsEmp(r.payee)) {
      const its = _bsInvItems(r).filter(x => String(x.inv || '').trim());
      const it = its.find(x => x.inv.trim().toUpperCase() === N);
      if (!it) continue;
      if (!_bsItemNames(r, it).map(_bsCashKey).some(k => keys.includes(k))) continue;
      let a = parseFloat(it.amt);
      if (!(a > 0)) a = r.pay_portion === 'partial'
        ? (its.length === 1 ? Math.abs(Number(r.amount) || 0) - _bsExtras(r).sum : 0)
        : (_bsWorkerWage(r, info, it) || 0);
      add(r.txn_date, Math.round(a * 100) / 100);
    } else if (r.payee === BS_PAYEE_CASH) {
      for (const x of _bsNoteItems(r)) {
        if (String(x.inv || '').trim().toUpperCase() !== N) continue;
        if (!String(x.who || '').split(/[,，、;；]/).map(_bsCashKey).some(k => keys.includes(k))) continue;
        add(r.txn_date, parseFloat(x.amt));
      }
    }
  }
  return out;
}
function _bsAmtDiff(box) {
  const amode = _bsAmtMode(box);
  if (!amode) return null;
  const items = _bsInvItems(box).filter(it => String(it.inv || '').trim());
  if (!items.length) return null;
  const bank = Math.abs(Number(box.amount) || 0);
  if (!(bank > 0)) return null;
  // 以系统发票数据为准 (公司收入 = 发票金额, 员工全额 = 发票上他的工资), 不看手填的
  // 「这张金额」; 系统里查不到的才用手填的。员工部分付款系统算不出这次付多少, 仍用手填的。
  const partial = amode === 'emp' && box.pay_portion === 'partial';
  let inv = 0;
  for (const it of items) {
    const a = partial ? (parseFloat(it.amt) || _bsInvExpected(box, it, amode))
      : (_bsInvExpected(box, it, amode) || parseFloat(it.amt));
    if (!(a > 0)) return null;
    inv += a;
  }
  const extras = _bsExtras(box).sum;
  const sum = inv + extras;
  return { bank, inv, extras, sum, diff: bank - sum };
}
// 「发票合计 $X」或「应付 $Z（发票 $X + 车补 $Y …）」
function _bsAmtSumLabel(box, d) {
  if (!d.extras) return '发票合计 ' + money(d.inv);
  return '应付合计 ' + money(d.sum) + '（发票 ' + money(d.inv) + _bsExtras(box).parts.map(p => ' + ' + p.label + ' ' + money(p.amt)).join('') + '）';
}
// ── 公司不符 (行内徽章与审核闸门共用) ──
// 标注选的公司和发票抬头对不上的 [{num, company}]; 发票信息还没查到的不算。
// 比较口径与抽屉里的自动核对一致 (去空格/标点/大小写, 相等或互相包含算一致)。
function _bsCompanyProbs(box) {
  if (_bsAnnCheckMode(box) !== 'full' || !box.payee) return [];
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const out = [];
  for (const it of _bsInvItems(box)) {
    const num = String(it.inv || '').trim().toUpperCase();
    if (!num) continue;
    const info = _bsInvCheckCache[num];
    if (!info || !info.found || !info.company_name) continue;
    const a = norm(box.payee), b = norm(info.company_name);
    if (!(a === b || a.includes(b) || b.includes(a)) && !_bsSameCompany(box.payee, info.company_name)) {
      out.push({ num, company: info.company_name });
    }
  }
  return out;
}
// 全列表批量核对: 把发票号一次查回系统发票信息 (金额/公司), 然后刷新行内徽章 ——
// 金额差和公司不符的红字不用点开抽屉, 列表上直接看到。
async function annCheckScanAll() {
  const need = new Set();
  for (const b of _bsBoxList) {
    if (!_bsAmtMode(b)) continue;
    for (const it of _bsInvItems(b)) {
      const n = String(it.inv || '').trim().toUpperCase();
      if (n && !(n in _bsInvCheckCache)) need.add(n);
    }
  }
  const nums = [...need];
  for (let i = 0; i < nums.length; i += 25) {
    try {
      const r = await annApi('/plaid/invoice-check?nums=' + encodeURIComponent(nums.slice(i, i + 25).join(',')));
      Object.assign(_bsInvCheckCache, (r && r.invoices) || {});
    } catch (e) { break; }
  }
  _bsBoxList.forEach(b => { if (_bsAmtMode(b)) annRefreshChip(b); });
}
// 「标注」筛选: none=未标注 / done=已标注 / incomplete=标注了但信息不全 (行内显示 ⚠缺… 的那些)
function annFilterRows(rows, mode) {
  if (!mode) return rows;
  if (mode === 'none') return rows.filter(t => !ANN[t.txn_id]);
  if (mode === 'done') return rows.filter(t => !!ANN[t.txn_id]);
  if (mode === 'incomplete') return rows.filter(t => ANN[t.txn_id] && !_bsNoteSatisfied(ANN[t.txn_id]));
  return rows;
}
// ── 行内徽章 + 抽屉开关 ──
function annChipHtml(txnId) {
  const b = ANN[txnId];
  if (!b) return '<button class="ann-add" data-txn="' + esc(txnId) + '" onclick="annOpen(this.dataset.txn)">＋ 标注</button>';
  // 信息不全: 直接写明缺什么 (缺用途/发票号/账期…), 不只画个三角让人猜
  let warn = '';
  if (!_bsNoteSatisfied(b)) {
    const miss = _bsNoteMissing(b);
    warn = miss.length
      ? ' <span style="color:#dc2626" title="还缺：' + esc(miss.join('、')) + '（在标注里补上即可，不用写备注）">⚠缺' + esc(miss.join('、')) + '</span>'
      : ' <span style="color:#dc2626" title="需要在「原因/备注」里写说明，或补全标注信息">⚠缺备注</span>';
  }
  const d = _bsAmtDiff(b);
  const diffNote = _bsDiffNote(b);
  const amtWarn = d && Math.abs(d.diff) >= 0.01 && diffNote
    ? ' <span style="color:#64748b" title="银行金额 ' + money(d.bank) + ' ≠ ' + esc(_bsAmtSumLabel(b, d)) + '；已备注：' + esc(diffNote).replace(/"/g, '&quot;') + '">📝差' + money(Math.abs(d.diff)) + '（已备注）</span>'
    : d && Math.abs(d.diff) >= 0.01
    ? ' <span style="color:#dc2626;font-weight:800" title="银行金额 ' + money(d.bank) + ' ≠ ' + esc(_bsAmtSumLabel(b, d)) + '，需在备注里解释">⚠️差' + money(Math.abs(d.diff)) + '</span>'
    : '';
  const comp = _bsCompanyProbs(b);
  const compWarn = comp.length
    ? ' <span style="color:#dc2626;font-weight:800" title="' + esc(comp.map(c => c.num + ' 发票开给 ' + c.company).join('；') + '，和标注选的公司不符，需在备注里说明原因') + '">⚠️公司不符</span>'
    : '';
  const linkMark = _bsBoxLinks(b).length ? ' 🪵' : '';   // 有 Bintique 木板账单等外部关联
  const label = _bsPayeeDisplay(b.payee) || (b.direction === 'in' ? '收入' : '支出') + '（待填）';
  const st = b.ann_status === 'pending' ? ' pending' : (b.ann_status === 'approved' ? ' approved' : '');
  const suffix = b.ann_status === 'pending' ? ' ⏳待审核' : (b.ann_status === 'approved' ? ' ✓' : '');
  return '<button class="ann-chip' + st + '" data-txn="' + esc(txnId) + '" onclick="annOpen(this.dataset.txn)" title="' + esc(label + suffix + (linkMark ? ' · 有木板账单关联' : '')) + '">' + esc(label) + suffix + linkMark + warn + amtWarn + compWarn + '</button>';
}
function annRefreshChip(box) {
  if (!box || !box.plaid_txn_id) return;
  const cell = document.querySelector('.ann-cell[data-txn="' + box.plaid_txn_id + '"]');
  if (cell) cell.innerHTML = annChipHtml(box.plaid_txn_id);
  updatePendBtn();
}
// 「待审核」筛选按钮: 有待审核标注时出现, 显示条数; 点击只看这些交易
let _pendingOnly = false;
function updatePendBtn() {
  const btn = document.getElementById('pendBtn');
  if (!btn) return;
  const n = _bsBoxList.filter(b => b.ann_status === 'pending').length;
  if (!n) { btn.style.display = 'none'; if (_pendingOnly) { _pendingOnly = false; loadTxns(); } return; }
  btn.style.display = '';
  btn.textContent = (_pendingOnly ? '✕ 退出待审核视图（' : '⏳ 待审核 ') + (_pendingOnly ? n + '）' : n + ' 条');
  btn.style.background = _pendingOnly ? '#fff7ed' : '';
  btn.style.borderColor = _pendingOnly ? '#fed7aa' : '';
  btn.style.color = _pendingOnly ? '#c2410c' : '';
}
function togglePending() {
  _pendingOnly = !_pendingOnly;
  updatePendBtn();
  loadTxns();
}
// 🪵 pallet.bintique.com 等外部系统 link 到这笔交易上的账单引用 (links 字段):
// 显示在标注抽屉里, 有 url 的可以点开直达对方的账单页。
function _bsBoxLinks(box) {
  let links = box && box.links;
  if (typeof links === 'string') { try { links = JSON.parse(links || '[]'); } catch (e) { links = []; } }
  return Array.isArray(links) ? links.filter(Boolean) : [];
}
function _bsLinksHtml(box) {
  const links = _bsBoxLinks(box);
  if (!links.length) return '';
  const rows = links.map(l => {
    const isPallet = String(l.system || '').toLowerCase().indexOf('pallet') >= 0 || String(l.system || '').toLowerCase().indexOf('bintique') >= 0;
    const icon = isPallet ? '🪵' : '🔗';
    const label = [l.label || l.ref || '账单', (!isPallet && l.system) ? l.system : ''].filter(Boolean).join(' · ');
    return l.url
      ? `<div>${icon} <a href="${esc(l.url)}" target="_blank" rel="noopener" style="color:#92400e;text-decoration:underline;font-weight:600">${esc(label)}</a></div>`
      : `<div>${icon} ${esc(label)}</div>`;
  }).join('');
  return `<div style="background:#fefce8;border:1px dashed #fde68a;border-radius:6px;padding:.35rem .5rem;margin-bottom:.35rem;font-size:.76rem;line-height:1.6">
    <div style="color:#92400e;font-weight:700">🪵 Bintique 木板账单 / 外部关联</div>${rows}</div>`;
}
function annStore(box) {
  if (typeof box.inv_items === 'string') { try { box.inv_items = JSON.parse(box.inv_items || '[]'); } catch (e) { box.inv_items = []; } }
  if (typeof box.links === 'string') { try { box.links = JSON.parse(box.links || '[]'); } catch (e) { box.links = []; } }
  const i = _bsBoxList.findIndex(b => b.id === box.id);
  if (i >= 0) _bsBoxList[i] = box; else _bsBoxList.push(box);
  if (box.plaid_txn_id) ANN[box.plaid_txn_id] = box;
  return box;
}
async function annLoadAll() {
  try {
    _annEnsureReviewFlag();
    const r = await annApi('/plaid/annotations');
    Object.values(r.annotations || {}).forEach(annStore);
    GUSTO_LINKS = r.gusto_links || {};
    updatePendBtn();
    annCheckScanAll().catch(() => {}); // 列表徽章上的金额差/公司不符红字
  } catch (e) { console.error(e); }
}
async function annOpen(txnId) {
  try {
    await Promise.all([bsEnsureCompanies(), bsEnsureWarehouses(), bsEnsureReferrers(), _annEnsureReviewFlag()]);
    const box = annStore(await annApi('/plaid/annotations', { method: 'POST', body: JSON.stringify({ txn_id: txnId }) }));
    _annOpenId = box.id;
    const t = _TXNS.find(x => x.txn_id === txnId);
    // 收支方向由交易金额定死 (Plaid 正数=支出)；旧标注若被改错，管理员打开时纠正回来
    if (t && ROLE === 'admin') {
      const expect = (t.amount || 0) > 0 ? 'out' : 'in';
      if (box.direction !== expect) {
        box.direction = expect;
        try { await annApi('/plaid/annotations/' + box.id, { method: 'PUT', body: JSON.stringify({ direction: expect }) }); } catch (e2) {}
      }
    }
    document.getElementById('annTxnInfo').textContent = t
      ? (t.date + ' · ' + (t.merchant || t.name || '') + ' · ' + money(-t.amount, t.currency))
      : ((box.txn_date || '') + ' · $' + (box.amount || 0));
    document.getElementById('annDrawer').classList.add('open');
    document.getElementById('annBackdrop').classList.add('open');
    // 打开抽屉时把这条的发票号标成要重查 —— Bintique 的合并账单会改版
    // (加减订单后金额变), 页面开久了别拿旧金额报「金额差」
    for (const it of _bsInvItems(box)) {
      const n = String(it.inv || '').trim().toUpperCase();
      if (n) _bsInvStale.add(n);
    }
    _bsRenderBoxPanel();
    annRefreshChip(box);
  } catch (e) { showToast(e.message || '打开标注失败', 'error'); }
}
function annClose() {
  document.getElementById('annDrawer').classList.remove('open');
  document.getElementById('annBackdrop').classList.remove('open');
  _annOpenId = null;
}
