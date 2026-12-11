// 文件类别、状态、阶段的中文名。前后端共用这一份（server 通过 src/domain/categories.js 引用）。

export const CLIENT_CATEGORIES = {
  identity: '身份与基本资料',
  contracts: '协议与合同',
  payments: '付款',
  ip_tests: '准父母检查',
  clinic: '诊所报告',
  travel: '行程',
  donor: '捐献者',
  surrogate: '代母',
  pregnancy: '怀孕与分娩',
  birth: '出生与证件',
  med_proof: '打针记录',
  comms: '沟通记录',
};

export const DONOR_CATEGORIES = {
  application: '申请与照片',
  verification: '身份与核实',
  agreement: '协议',
  medical: '医疗检查',
  psych: '心理评估',
  legal: '法律',
  schedule: '日程与行程',
  video: '视频与回访',
  compensation: '补偿与报销',
  med_proof: '打针记录',
  comms: '沟通记录',
};

export const ALL_CATEGORIES = { ...CLIENT_CATEGORIES, ...DONOR_CATEGORIES };

export const CASE_TYPES = {
  freeze: '冻卵',
  own_egg_surrogacy: '自卵 + 代孕',
  donor_egg_surrogacy: '捐卵 + 代孕',
};

export const CASE_STATUS = {
  Lead: '线索', Client: '已签约', Matched: '已匹配代母', Pregnant: '已怀孕',
  Delivered: '已出生', 'Baby Home': '已回家', Closed: '已结案', 'On Hold': '暂停', Withdrawn: '退出',
};

export const DONOR_STATUS = {
  Lead: '线索', Qualified: '预审通过', Aspirant: '已面试建档', Candidate: '已上架可匹配',
  'Active Donor': '周期进行中', Disqualified: '不合格', Paused: '暂停', Retired: '不再捐献',
};

export const CYCLE_STATUS = {
  Proposed: '已推荐', Matched: '匹配确认', Cleared: '关卡通过', 'In Cycle': '促排中',
  Retrieved: '已取卵', Closed: '已结清', Cancelled: '已取消',
  Collecting: '取精中', Quarantine: '隔离中', Released: '已放行',
};

export const FUNNEL = {
  lead: '线索', prescreen: '预审', application: '完整申请', interview: '视频面试', aspirant: 'Aspirant', candidate: 'Candidate',
};

export const GATES = { medical: '医疗', psych: '心理', legal: '法律', background: '背景调查', funded: '资金到位' };

export const CHANNELS = { wechat: '微信', whatsapp: 'WhatsApp', email: '邮件', phone: '电话', meeting: '会议 / 视频', sms: '短信', portal: '门户' };
export const COUNTERPARTIES = { client: '客户', clinic: '诊所', lawyer: '律师', surrogate_side: '代母方', donor: '捐献者', bank: '精卵库', other: '其他' };

// ───────── 员工角色与权限 ─────────
// 管理员永远拥有全部权限；其他人的权限由管理员在"员工与权限"页逐项勾选（存在 users.permissions）。
export const CLIENT_SOURCES = { 网站: '网站', 社交媒体: '社交媒体', 转介: '转介', 合作机构: '合作机构', 其他: '其他' };

export const ROLES = { admin: '管理员', cs: '国内客服', ip_coord: 'IP 协调员', donor_coord: '捐献者协调员', finance: '财务', readonly: '只读' };

export const PERMISSIONS = [
  { key: 'client.contact', group: '客户', label: '看客户联系方式', hint: '微信、电话、邮箱。没有这项只显示 ***' },
  { key: 'client.edit', group: '客户', label: '新建 / 修改客户', hint: '建客户档案和案例，改基本信息' },
  { key: 'step.work', group: '流程', label: '推进步骤', hint: '勾完成、上传文件、记沟通' },
  { key: 'match', group: '流程', label: '选 / 换捐献者', hint: '给客户选定捐献者，自动开周期' },
  { key: 'payment', group: '流程', label: '标记付款', hint: '把应付款标为已付' },
  { key: 'donor.create', group: '捐献者', label: '新建捐献者', hint: '招募漏斗里加人（招募网站来的会自动建）' },
  { key: 'donor.edit', group: '捐献者', label: '建 / 改捐献者档案', hint: '身高、血型、学历、AMH、自我介绍……客户在目录里看到的那份；还有指定对接人、报价' },
  { key: 'donor.egg', group: '捐献者', label: '对接捐卵者', hint: '可以被指定为捐卵者的对接人，工作台"我对接的"里看到她们' },
  { key: 'donor.sperm', group: '捐献者', label: '对接捐精者', hint: '可以被指定为捐精者的对接人' },
  { key: 'donor.identity', group: '捐献者', label: '看捐献者真实身份', hint: '姓名、电话；没有这项只看到编号' },
  { key: 'doc.sensitive', group: '文件', label: '打开敏感文件', hint: '身份证件、体检、心理评估；每次打开留痕' },
  { key: 'mail.send', group: '机构', label: '给诊所发邮件', hint: '问进展、要文件、发附件；诊所回信的附件归档要"推进步骤"' },
  { key: 'clinic.edit', group: '机构', label: '维护对接诊所', hint: '新增诊所、改联系人' },
];
export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

/** 新建员工时按角色预勾的权限，管理员之后可以逐项改 */
export const ROLE_DEFAULTS = {
  cs: ['client.contact', 'client.edit', 'step.work', 'match', 'donor.create', 'donor.edit', 'donor.egg', 'donor.sperm', 'donor.identity', 'doc.sensitive', 'mail.send'],
  ip_coord: ['step.work', 'doc.sensitive', 'mail.send'],
  donor_coord: ['step.work', 'donor.create', 'donor.edit', 'donor.egg', 'donor.sperm', 'donor.identity', 'doc.sensitive', 'mail.send'],
  finance: ['payment', 'client.contact'],
  readonly: [],
};

export const ORG_KINDS = { clinic: '诊所', law: '律所', sperm_bank: '精子库', egg_bank: '卵子库', hospital: '医院', insurance: '保险', surrogacy_agency: '代孕机构', other: '其他' };
export const COUNTRIES = { US: '美国', MX: '墨西哥', CN: '中国', other: '其他' };

// ───────── 捐献者档案（去身份化，客户在目录里看到的） ─────────
// kind：只对捐卵 / 捐精显示。type：number / select / text / textarea
export const PROFILE_FIELDS = [
  { k: 'age', label: '年龄', type: 'number' },
  { k: 'height_cm', label: '身高（cm）', type: 'number' },
  { k: 'weight_kg', label: '体重（kg）', type: 'number' },
  { k: 'bmi', label: 'BMI', type: 'number', step: '0.1' },
  { k: 'blood', label: '血型', type: 'select', options: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] },
  { k: 'ethnicity', label: '族裔', type: 'text', hint: '如 Chinese、Korean、Caucasian / Irish' },
  { k: 'eyes', label: '眼睛颜色', type: 'select', options: ['Brown', 'Black', 'Hazel', 'Green', 'Blue', 'Gray'] },
  { k: 'hair', label: '头发颜色', type: 'select', options: ['Black', 'Dark brown', 'Brown', 'Light brown', 'Blonde', 'Red'] },
  { k: 'education', label: '学历', type: 'select', options: ['High school', 'Some college', 'Associate', 'Bachelor', 'Master', 'Doctorate'] },
  { k: 'school', label: '学校 / 专业', type: 'text' },
  { k: 'occupation', label: '职业', type: 'text' },
  { k: 'amh', label: 'AMH（ng/mL）', type: 'number', step: '0.01', kind: 'egg' },
  { k: 'afc', label: 'AFC（窦卵泡数）', type: 'number', kind: 'egg' },
  { k: 'motility', label: '精子活力', type: 'text', kind: 'sperm', hint: '如 62%' },
  { k: 'count', label: '精子密度', type: 'text', kind: 'sperm', hint: '如 85M/mL' },
  { k: 'open_id', label: '开放身份（孩子满 18 岁后可以联系）', type: 'select', options: ['愿意', '不愿意', '还没决定'], kind: 'sperm' },
  { k: 'bio', label: '自我介绍（客户看）', type: 'textarea' },
];
export const PROFILE_KEYS = PROFILE_FIELDS.map((f) => f.k);
