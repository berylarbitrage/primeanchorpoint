// 流程模块。一个案例类型 = 几个模块拼起来（见 index.js）。
// 这里的内容来自设计文档"文件时间线"两张表；4 份 SOP 定稿后按定稿改这里，再 bump 版本。
//
// 步骤字段：
//   key     模板内唯一
//   stage   阶段 key
//   name    步骤名
//   role    默认负责角色 ip / donor / finance
//   docs    必传文件 [{cat, label}]，没传齐不能完成
//   when    条件，和案例/周期 settings 比对；不满足就不生成
//   gate    关卡：['medical','psych','legal','background','funded']，没过不能完成
//   sets    完成后改状态 {case|donor|cycle: 'Status'}
//   clears  完成即记一项 clearance：['medical', ...]
//   funds   完成即视为"资金到位"
//   shared  两边共享 {key, owner:'ivf'|'donor'}，非 owner 那边是只读镜像
//   loop    'transfer'：验孕阴性时这一组步骤重新生成
//   outcome 'beta'：完成时要选阳性 / 阴性
//   list    true：完成时设 donors.listed = true（上架）
//   who     客户案例里落到哪个家庭成员：'F' 女方、'M' 男方、'each' 每人一条（如各自的知情同意书）。
//           不写 = 全家的（机构协议、付款、代孕）。家庭只有一个人时就是这个人。

const d = (cat, label) => ({ cat, label });

// ───────────── 客户侧 ─────────────

export const CASE_STAGES = [
  ['consult', '咨询签约'], ['testing', '检查'], ['retrieval', '取卵周期'], ['freezing', '冻卵'],
  ['donor_egg', '捐卵'], ['embryo', '胚胎'], ['surrogacy', '代孕'], ['transfer', '移植怀孕'],
  ['birth', '出生回家'], ['closing', '结案'],
];

export const caseModules = {
  consult: [
    { key: 'consult_call', stage: 'consult', name: '咨询电话', role: 'ip', docs: [d('comms', '咨询记录中文摘要')] },
    { key: 'quote', stage: 'consult', name: '发报价', role: 'ip', docs: [d('contracts', '报价单')] },
    { key: 'sign', stage: 'consult', name: '签约', role: 'ip', docs: [d('contracts', '机构协议'), d('contracts', '价格单')],
      sets: { case: 'Client' }, shared: { key: 'ip_sign', owner: 'ivf' } },
    { key: 'payment_service', stage: 'consult', name: '收款', role: 'finance', docs: [d('payments', '电汇凭证')],
      shared: { key: 'ip_paid', owner: 'ivf' } },
    { key: 'profile', stage: 'consult', name: '建档', role: 'ip', docs: [d('identity', '护照或身份证件')],
      shared: { key: 'ip_file', owner: 'ivf' } },
    { key: 'clinic_consult', stage: 'consult', name: '诊所面诊', role: 'ip', docs: [d('clinic', '面诊记录')] },
  ],
  mom_tests: [
    { key: 'mom_tests', stage: 'testing', name: '准妈妈检查', role: 'ip', who: 'F', docs: [d('ip_tests', 'AMH'), d('ip_tests', '传染病'), d('ip_tests', '携带者筛查')] },
  ],
  consents: [
    { key: 'person_consents', stage: 'testing', name: '诊所知情同意书', role: 'ip', who: 'each', docs: [d('contracts', '诊所知情同意书')] },
  ],
  dad_tests: [
    { key: 'dad_tests', stage: 'testing', name: '准爸爸检查', role: 'ip', who: 'M', docs: [d('ip_tests', '传染病'), d('ip_tests', '精液分析')],
      when: { sperm_source: 'partner' } },
    { key: 'donor_sperm', stage: 'testing', name: '选用捐精', role: 'ip', docs: [d('donor', '捐精者资料（自己招募的或精子库）'), d('donor', '精子库购买确认或取精安排')],
      when: { sperm_source: 'donor' } },
  ],
  retrieval: [
    { key: 'stim_schedule', stage: 'retrieval', name: '促排日程', role: 'ip', who: 'F', docs: [d('clinic', '促排日程和用药单')] },
    { key: 'trip', stage: 'retrieval', name: '出行', role: 'ip', docs: [d('travel', '机票'), d('travel', '酒店确认')] },
    { key: 'monitoring', stage: 'retrieval', name: '促排监测（4–5 次 B 超）', role: 'ip', who: 'F', docs: [d('clinic', 'B 超和抽血结果')] },
    { key: 'retrieval', stage: 'retrieval', name: '取卵', role: 'ip', who: 'F', docs: [d('clinic', '取卵报告')] },
  ],
  sperm_ready: [
    { key: 'sperm_ready', stage: 'retrieval', name: '精子到位', role: 'ip', who: 'M', docs: [d('clinic', '取精确认或运单')] },
  ],
  freezing: [
    { key: 'egg_freeze', stage: 'freezing', name: '冻卵', role: 'ip', docs: [d('clinic', '冻卵数量报告'), d('contracts', '储存协议')] },
  ],
  donor_egg: [
    { key: 'donor_choose', stage: 'donor_egg', name: '推荐捐献者、客户选定', role: 'ip', docs: [d('donor', '发给客户的资料包'), d('comms', '客户选择确认')] },
    { key: 'egg_payment_2', stage: 'donor_egg', name: '捐卵第 2 期到账', role: 'finance', docs: [d('payments', '电汇凭证')],
      shared: { key: 'egg_payment_2', owner: 'ivf' } },
    { key: 'donor_retrieved', stage: 'donor_egg', name: '捐献者取卵完成', role: 'ip', docs: [],
      shared: { key: 'egg_retrieval', owner: 'donor' } },
    { key: 'donor_settled', stage: 'donor_egg', name: '捐卵部分结清（信托记支出）', role: 'finance', docs: [],
      shared: { key: 'egg_settle', owner: 'donor' } },
  ],
  embryo: [
    { key: 'fertilization', stage: 'embryo', name: '受精培养', role: 'ip', docs: [d('clinic', '第 5–7 天胚胎报告')] },
    { key: 'pgt', stage: 'embryo', name: 'PGT（如做）', role: 'ip', docs: [d('clinic', 'PGT 报告')] },
    { key: 'embryo_freeze', stage: 'embryo', name: '胚胎冷冻', role: 'ip', docs: [d('clinic', '冷冻记录'), d('contracts', '胚胎储存协议')] },
  ],
  surrogacy: [
    { key: 'gc_preferences', stage: 'surrogacy', name: '代母偏好表', role: 'ip', docs: [d('surrogate', '代母偏好表')] },
    { key: 'gc_select', stage: 'surrogacy', name: '选代母', role: 'ip', docs: [d('surrogate', '合作方的代母资料'), d('comms', '匹配通话记录')] },
    { key: 'gc_match', stage: 'surrogacy', name: '匹配确认 · 代孕第 1 期', role: 'finance', docs: [d('payments', '代孕第 1 期电汇凭证')],
      sets: { case: 'Matched' } },
    { key: 'gc_screening', stage: 'surrogacy', name: '代母三项筛查', role: 'ip', docs: [d('surrogate', '医疗 clearance'), d('surrogate', '心理 clearance'), d('surrogate', '背景调查')],
      clears: ['medical', 'psych', 'background'] },
    { key: 'gc_contract', stage: 'surrogacy', name: '代孕合同', role: 'ip', docs: [d('contracts', '代孕合同'), d('contracts', '法律 clearance')],
      clears: ['legal'] },
    { key: 'gc_insurance', stage: 'surrogacy', name: '代母保险', role: 'ip', docs: [d('surrogate', '健康险保单'), d('surrogate', '人寿险保单')] },
    { key: 'gc_funding', stage: 'surrogacy', name: '资金到位', role: 'finance', docs: [d('payments', '信托回执')], funds: true },
  ],
  transfer: [
    { key: 'transfer_schedule', stage: 'transfer', name: '移植日程', role: 'ip', docs: [d('clinic', '移植日程和用药单'), d('travel', '代母行程')],
      gate: ['medical', 'psych', 'legal', 'funded'], loop: 'transfer' },
    { key: 'transfer', stage: 'transfer', name: '移植', role: 'ip', docs: [d('clinic', '移植报告')], loop: 'transfer' },
    { key: 'beta', stage: 'transfer', name: '验孕（两次 beta）', role: 'ip', docs: [d('pregnancy', 'beta 结果')], loop: 'transfer', outcome: 'beta' },
    { key: 'heartbeat', stage: 'transfer', name: '心跳 B 超、转产科', role: 'ip', docs: [d('pregnancy', 'B 超报告'), d('pregnancy', '首次产检记录')] },
    { key: 'monthly', stage: 'transfer', name: '每月月付与产检（含 20 周大排畸）', role: 'finance', docs: [d('payments', '月付凭证')] },
  ],
  birth: [
    { key: 'hospital', stage: 'birth', name: '选医院、出生计划', role: 'ip', docs: [d('pregnancy', '医院确认'), d('pregnancy', '出生计划')] },
    { key: 'parentage', stage: 'birth', name: '亲权令', role: 'ip', docs: [d('birth', '法院亲权令')] },
    { key: 'ip_travel', stage: 'birth', name: '客户出行', role: 'ip', docs: [d('travel', '机票'), d('travel', '住宿确认')] },
    { key: 'delivery', stage: 'birth', name: '出生、出院', role: 'ip', docs: [d('pregnancy', '出生通知'), d('pregnancy', '出院文件')], sets: { case: 'Delivered' } },
    { key: 'gc_postpartum', stage: 'birth', name: '代母产后补偿', role: 'finance', docs: [d('payments', '付款凭证')] },
    { key: 'baby_docs', stage: 'birth', name: '出生证、海牙认证、护照', role: 'ip', docs: [d('birth', '出生证认证副本'), d('birth', '海牙认证件'), d('birth', '宝宝护照')],
      sets: { case: 'Baby Home' } },
  ],
  closing_trust: [
    { key: 'close_trust', stage: 'closing', name: '关闭信托', role: 'finance', docs: [d('payments', '最终对账单（余额为 0）')] },
  ],
  closing: [
    { key: 'leftover', stage: 'closing', name: '剩余卵子或胚胎处置', role: 'ip', docs: [d('contracts', '签好的处置表')], sets: { case: 'Closed' } },
  ],
};

// ───────────── 捐献者侧 ─────────────

export const DONOR_STAGES = [
  ['recruit', '招募'], ['onboard', '建档'], ['match', '匹配'], ['screen', '筛查'], ['cycle', '周期'], ['close', '结案'],
  ['collect', '取精'], ['release', '放行分配'],
];

// 捐献者建档（每人一次）：SOP 第 1–11 步
export const donorOnboarding = [
  { key: 'prescreen', stage: 'recruit', name: '预审', role: 'donor', docs: [d('application', '预审问答')], sets: { donor: 'Qualified' } },
  { key: 'application', stage: 'recruit', name: '完整申请', role: 'donor', docs: [d('application', '申请表'), d('application', '照片')] },
  { key: 'interview', stage: 'recruit', name: '视频面试', role: 'donor', docs: [d('video', '面试录像'), d('comms', '面试记录')], sets: { donor: 'Aspirant' } },
  { key: 'donor_profile', stage: 'onboard', name: '制作档案', role: 'donor', docs: [d('application', '捐献者档案 PDF')] },
  { key: 'verify', stage: 'onboard', name: '身份核实', role: 'donor', docs: [d('verification', '身份证件'), d('verification', '核实结果')] },
  { key: 'benefits', stage: 'onboard', name: '福利包 / 捐献协议', role: 'donor', docs: [d('agreement', '签好的文件')], sets: { donor: 'Candidate' }, list: true },
];

// 捐卵周期（每次匹配一个）：SOP 第 12–32 步
export const eggCycle = [
  { key: 'recommend', stage: 'match', name: '推荐给客户或蛋库', role: 'donor', docs: [d('comms', '资料和报价')] },
  { key: 'match_confirm', stage: 'match', name: '匹配确认', role: 'donor', docs: [d('agreement', '匹配单'), d('agreement', '诊所签收确认')],
    sets: { cycle: 'Matched', donor: 'Active Donor' } },
  { key: 'ip_sign', stage: 'match', name: 'IP 签约', role: 'ip', docs: [], when: { match_target: 'ip' }, shared: { key: 'ip_sign', owner: 'ivf' } },
  { key: 'ip_paid', stage: 'match', name: 'IP 信托第 1 期', role: 'finance', docs: [], when: { match_target: 'ip' }, shared: { key: 'ip_paid', owner: 'ivf' } },
  { key: 'ip_file', stage: 'match', name: '建 IP 档案', role: 'ip', docs: [], when: { match_target: 'ip' }, shared: { key: 'ip_file', owner: 'ivf' } },
  { key: 'medical', stage: 'screen', name: '医疗筛查', role: 'donor', docs: [d('medical', 'AMH'), d('medical', '传染病'), d('medical', '遗传筛查')], clears: ['medical'] },
  { key: 'psych', stage: 'screen', name: '心理评估', role: 'donor', docs: [d('psych', '心理报告')], clears: ['psych'] },
  { key: 'legal', stage: 'screen', name: '法律', role: 'donor', docs: [d('legal', '合同'), d('legal', '法律 clearance')], clears: ['legal'] },
  { key: 'installment2', stage: 'screen', name: '第 2 期到账', role: 'finance', docs: [], funds: true,
    shared: { key: 'egg_payment_2', owner: 'ivf' } },
  { key: 'cycle_schedule', stage: 'cycle', name: '周期日程', role: 'donor', docs: [d('schedule', '周期日程')],
    gate: ['medical', 'psych', 'legal', 'funded'], sets: { cycle: 'In Cycle' } },
  { key: 'donor_trip', stage: 'cycle', name: '出行', role: 'donor', docs: [d('schedule', '机票'), d('schedule', '酒店')], when: { travel: 'yes' } },
  { key: 'stim_appts', stage: 'cycle', name: '促排预约（4–5 次）', role: 'donor', docs: [d('medical', '预约结果')] },
  { key: 'first_shot', stage: 'cycle', name: '首针', role: 'donor', docs: [d('video', '打针视频')] },
  { key: 'egg_retrieval', stage: 'cycle', name: '取卵完成', role: 'donor', docs: [d('compensation', '取卵确认')],
    sets: { cycle: 'Retrieved' }, shared: { key: 'egg_retrieval', owner: 'donor' } },
  { key: 'followup', stage: 'cycle', name: '术后回访', role: 'donor', docs: [d('video', '回访记录')] },
  { key: 'reimburse', stage: 'close', name: '报销与视频', role: 'finance', docs: [d('compensation', '收据'), d('compensation', '付款凭证')] },
  { key: 'cycle_records', stage: 'close', name: '诊所周期记录', role: 'donor', docs: [d('medical', '周期记录')] },
  { key: 'egg_settle', stage: 'close', name: '结清捐卵部分', role: 'finance', docs: [d('compensation', '补偿付款凭证')],
    sets: { cycle: 'Closed' }, shared: { key: 'egg_settle', owner: 'donor' } },
];

// 捐精周期（草案，按设计文档"捐精怎么管"）
export const spermCycle = [
  { key: 'semen_analysis', stage: 'screen', name: '初次精液分析', role: 'donor', docs: [d('medical', '精液分析报告')] },
  { key: 'sperm_screening', stage: 'screen', name: '体检、传染病、遗传筛查', role: 'donor', docs: [d('medical', '筛查报告')], clears: ['medical'] },
  { key: 'sperm_psych', stage: 'screen', name: '心理评估', role: 'donor', docs: [d('psych', '心理报告')], clears: ['psych'] },
  { key: 'sperm_agreement', stage: 'screen', name: '签捐献协议', role: 'donor', docs: [d('agreement', '捐献协议')], sets: { cycle: 'Collecting', donor: 'Active Donor' } },
  { key: 'collections', stage: 'collect', name: '多次取精冷冻', role: 'donor', docs: [d('medical', '取精记录')], sets: { cycle: 'Quarantine' } },
  { key: 'retest', stage: 'release', name: '隔离期满复检放行', role: 'donor', docs: [d('medical', '复检报告')], gate: ['medical', 'psych'], sets: { cycle: 'Released' } },
  { key: 'allocate', stage: 'release', name: '分配', role: 'donor', docs: [d('agreement', '分配单'), d('agreement', '运单')] },
  { key: 'sperm_comp', stage: 'release', name: '结算补偿', role: 'finance', docs: [d('compensation', '付款凭证')], sets: { cycle: 'Closed' } },
];
