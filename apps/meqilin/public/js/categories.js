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

export const CHANNELS = { wechat: '微信', whatsapp: 'WhatsApp', email: '邮件', phone: '电话', meeting: '会议', sms: '短信' };
export const COUNTERPARTIES = { client: '客户', clinic: '诊所', lawyer: '律师', surrogate_side: '代母方', donor: '捐献者', bank: '精卵库', other: '其他' };
