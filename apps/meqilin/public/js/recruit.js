// 美麒麟招募网站（捐献者招募网站）的申请状态 ↔ 美麒麟的招募漏斗 / 捐献者状态。前后端、演示版共用。
// 招募网站后台流程：预审（new）→ 联系过（contacted）→ "Move to next step" 发注册链接（full_app_pending）
// → 交了完整申请（full_app_submitted）→ "Approve for screening"（screening）→ active → matched → completed；拒绝 / 退出。
export const RECRUIT_STATUSES = ['new', 'contacted', 'full_app_pending', 'full_app_submitted', 'screening', 'active', 'matched', 'completed', 'rejected', 'withdrawn'];

export const RECRUIT_LABELS = {
  new: '新预审', contacted: '已联系', full_app_pending: '等完整申请', full_app_submitted: '完整申请已交',
  screening: '筛查中', active: '可匹配', matched: '已匹配', completed: '已完成', rejected: '已拒绝', withdrawn: '已退出',
};

// 和招募网站后台列表的分组一样
export const RECRUIT_STAGES = {
  decide: ['new', 'contacted'], waiting: ['full_app_pending'], review: ['full_app_submitted'],
  progress: ['screening', 'active', 'matched'], done: ['completed'], declined: ['rejected', 'withdrawn'],
};

const MAP = {
  new: ['prescreen', 'Lead'],
  contacted: ['prescreen', 'Lead'],
  full_app_pending: ['application', 'Qualified'],
  full_app_submitted: ['application', 'Qualified'],
  screening: ['interview', 'Aspirant'],
  active: ['candidate', 'Candidate'],
  matched: ['candidate', 'Active Donor'],
  completed: ['candidate', 'Retired'],
  rejected: [null, 'Disqualified'],
  withdrawn: [null, 'Disqualified'],
};
const FUNNEL_ORDER = ['lead', 'prescreen', 'application', 'interview', 'aspirant', 'candidate'];

// 招募阶段的建档步骤在招募网站上做完了：漏斗走到哪一格，之前的这几步就算完成（预审 → 完整申请 → 视频面试）
const RECRUIT_STEPS = { prescreen: 'application', application: 'interview', interview: 'aspirant' };
export const recruitDoneSteps = (funnel) => Object.keys(RECRUIT_STEPS)
  .filter((k) => FUNNEL_ORDER.indexOf(funnel) >= FUNNEL_ORDER.indexOf(RECRUIT_STEPS[k]));
const STATUS_ORDER = ['Lead', 'Qualified', 'Aspirant', 'Candidate', 'Active Donor', 'Retired'];

/**
 * 招募网站状态 → 要改成的 { funnel_stage, status }。只往前走，不把我们这边已经推进的退回去；
 * 拒绝 / 退出一律改成 Disqualified。不用改就返回 null。
 */
export function recruitTarget(recruitStatus, current = {}) {
  const m = MAP[recruitStatus];
  if (!m) return null;
  const [funnel, status] = m;
  if (status === 'Disqualified') return current.status === 'Disqualified' ? null : { funnel_stage: current.funnel_stage || 'lead', status };
  const fwdF = FUNNEL_ORDER.indexOf(funnel) > FUNNEL_ORDER.indexOf(current.funnel_stage || 'lead');
  const fwdS = STATUS_ORDER.indexOf(status) > STATUS_ORDER.indexOf(current.status || 'Lead');
  if (!fwdF && !fwdS) return null;
  return { funnel_stage: fwdF ? funnel : current.funnel_stage, status: fwdS ? status : current.status };
}
