// 状态、阶段、角色、决定：前端、后端、在线演示共用。
export const BRAND = 'Good Beginnings Club';

export const STATUSES = ['new', 'contacted', 'full_app_pending', 'full_app_submitted', 'screening', 'active', 'matched', 'completed', 'rejected', 'withdrawn'];
export const STATUS_ZH = {
  new: '新预审', contacted: '已联系', full_app_pending: '等完整申请', full_app_submitted: '完整申请已交', screening: '筛查中',
  active: '可匹配', matched: '已匹配', completed: '已完成', rejected: '已拒绝', withdrawn: '已退出',
};
export const STATUS_EN = {
  new: 'New', contacted: 'Contacted', full_app_pending: 'Full app pending', full_app_submitted: 'Full app submitted', screening: 'Screening',
  active: 'Active', matched: 'Matched', completed: 'Completed', rejected: 'Rejected', withdrawn: 'Withdrawn',
};
// 申请人在门户里看到的说法
export const STATUS_APPLICANT = {
  new: 'Under review', contacted: 'Under review', full_app_pending: 'Full application in progress', full_app_submitted: 'Full application submitted — under review',
  screening: 'Approved — screening', active: 'Active donor', matched: 'Matched with a family', completed: 'Donation completed', rejected: 'Closed', withdrawn: 'Withdrawn',
};

// 招募看板的阶段：一个阶段包含几种状态；urgent = 等团队处理
export const STAGES = [
  { id: 'decide', zh: '等你决定', en: 'Needs your decision', statuses: ['new', 'contacted'], urgent: true },
  { id: 'waiting', zh: '等申请人', en: 'Waiting for applicant', statuses: ['full_app_pending'], urgent: false },
  { id: 'review', zh: '完整申请待审', en: 'Full app to review', statuses: ['full_app_submitted'], urgent: true },
  { id: 'progress', zh: '筛查与匹配', en: 'Screening & matching', statuses: ['screening', 'active', 'matched'], urgent: false },
  { id: 'done', zh: '已完成', en: 'Completed', statuses: ['completed'], urgent: false },
  { id: 'declined', zh: '拒绝 / 退出', en: 'Declined / withdrawn', statuses: ['rejected', 'withdrawn'], urgent: false },
];
export const stageOf = (status) => STAGES.find((s) => s.statuses.includes(status))?.id;

// 三个决定：从哪些状态可以做
export const DECISIONS = {
  next_step: { from: ['new', 'contacted', 'full_app_pending', 'rejected', 'withdrawn'], to: 'full_app_pending' },
  decline: { from: ['new', 'contacted', 'full_app_pending', 'full_app_submitted', 'screening'], to: 'rejected' },
  screening: { from: ['full_app_submitted'], to: 'screening' },
};

// 团队角色和能做的事
export const ROLES = { owner: '所有者', admin: '管理员', coordinator: '协调员', viewer: '只读', applicant: '申请人' };
export const STAFF_ROLES = ['owner', 'admin', 'coordinator', 'viewer'];
export const CAN = {
  view: ['owner', 'admin', 'coordinator', 'viewer'],             // 看申请（含联系方式、照片）
  edit: ['owner', 'admin', 'coordinator'],                        // 做决定、改状态、记笔记、发消息
  export: ['owner', 'admin'],                                     // 导出 CSV
  delete: ['owner', 'admin'],                                     // 删除申请人数据
  team: ['owner', 'admin'],                                       // 邀请成员、改角色
  grant_admin: ['owner'],                                         // 给 / 收管理员
};
export const can = (role, what) => (CAN[what] || []).includes(role);

export const DONOR_TYPE = { egg: '捐卵', sperm: '捐精' };
export const DONOR_TYPE_EN = { egg: 'Egg donor', sperm: 'Sperm donor' };
export const HOW_HEARD = ['Google', 'Instagram', 'TikTok', 'Facebook', 'Friend', 'Other'];
export const EDUCATION = ['High school', 'Some college', 'Currently in college', "Bachelor's", 'Graduate', 'Doctorate (PhD)'];
export const SCHOOL_LEVELS = ['Associate degree', "Bachelor's degree", "Master's degree", 'Doctorate (PhD)', 'Professional degree (MD, JD, etc.)', 'Other / non-degree'];
export const BIRTH_CONTROL = ['None', 'Pill', 'IUD', 'Implant', 'Shot', 'Other'];
export const CONTACT_TOPICS = ['Egg donation', 'Sperm donation', 'Referral program', 'My application', 'Other'];

// 证件 / 报告（可选）：rec = 推荐先传
export const DOC_TYPES = [
  { k: 'degree', label: 'Diploma or degree', rec: true }, { k: 'transcript', label: 'Transcript' },
  { k: 'physical', label: 'Recent physical exam', rec: true }, { k: 'bloodwork', label: 'Bloodwork', rec: true },
  { k: 'genetic', label: 'Genetic carrier screening' }, { k: 'karyotype', label: 'Karyotype' }, { k: 'infectious', label: 'Infectious disease panel' },
  { k: 'hormones', label: 'Hormone tests (AMH, FSH)', rec: true, type: 'egg' }, { k: 'ultrasound', label: 'Ultrasound / AFC', type: 'egg' },
  { k: 'egg_donation_records', label: 'Previous egg donation records', type: 'egg' },
  { k: 'semen_analysis', label: 'Semen analysis', rec: true, type: 'sperm' }, { k: 'sperm_bank_records', label: 'Sperm bank records', type: 'sperm' },
  { k: 'psych', label: 'Psychological evaluation' }, { k: 'vaccination', label: 'Vaccination record' }, { k: 'other', label: 'Other' },
];

// 拒绝信模板（可改）。{firstName} {brand}
export const DECLINE_TEMPLATES = [
  { k: 'general', label: '一般：暂不继续', subject: 'An update on your application', body: `Hi {firstName},\n\nThank you so much for your interest in {brand} and for taking the time to apply. After careful review, we've decided not to move forward with your application at this time.\n\nThis isn't a reflection of you as a person — our programs have specific requirements set by our partner clinics. We truly appreciate you thinking of helping families grow.\n\nWarmly,\nThe {brand} team` },
  { k: 'requirements', label: '不符合项目要求', subject: 'An update on your application', body: `Hi {firstName},\n\nThank you for applying to {brand}. Our partner clinics have medical and program guidelines we need to follow, and based on the information you shared, we're not able to move forward right now.\n\nIf your situation changes, you're always welcome to apply again.\n\nWarmly,\nThe {brand} team` },
  { k: 'area', label: '暂不服务你所在地区', subject: 'An update on your application', body: `Hi {firstName},\n\nThank you for applying to {brand}. Right now we aren't working with donors in your area, so we can't move forward with your application.\n\nWe'll keep your details on file and reach out if that changes.\n\nWarmly,\nThe {brand} team` },
  { k: 'blank', label: '空白信', subject: 'An update on your application', body: '' },
];
export const NEXT_STEP_NOTE = `We loved reading your pre-screen! The full application takes about 30–45 minutes, and it saves as you go — you can finish it over a few sittings.`;
export const SCREENING_TEMPLATE = {
  subject: 'Your application is approved — next steps with {brand}',
  body: `Hi {firstName},\n\nGreat news — your application has been approved for the next stage!\n\nOnce there's a potential match, we'll start a background check and medical screening with one of our partner clinics. Matching can take a little while, so thank you for your patience.\n\nIf anything changes (a new phone number, a move, a change in your health), just reply to this email or message us from your portal.\n\nWarmly,\nThe {brand} team`,
};
// 发消息的模板
export const MESSAGE_TEMPLATES = [
  { k: 'call', label: '约一个介绍电话', subject: "Let's set up a quick intro call", body: 'Hi {firstName},\n\nThanks for applying to {brand}! I would love to set up a short 15-minute call to get to know you and answer any questions. What days and times work best for you this week?\n\nTalk soon,' },
  { k: 'finish', label: '提醒：填完完整申请', subject: 'Reminder: finish your full application', body: "Hi {firstName},\n\nJust a friendly reminder that your full application is waiting for you. It saves as you go, so you can pick up right where you left off: {portalUrl}\n\nLet me know if you have any questions!" },
  { k: 'info', label: '还需要一点信息', subject: 'We need a bit more information', body: 'Hi {firstName},\n\nThanks for your application! Before we move forward, could you tell us a little more about:\n\n- \n\nYou can reply here or message us from your portal: {portalUrl}' },
  { k: 'screening', label: '下一步：筛查', subject: 'Next steps: screening', body: "Hi {firstName},\n\nHere's what happens next with your screening:\n\n- \n\nLet me know if you have any questions." },
  { k: 'blank', label: '空白', subject: '', body: '' },
];
export const fillTemplate = (t, vars) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m));

export const REFERRAL_BONUS = 500;
