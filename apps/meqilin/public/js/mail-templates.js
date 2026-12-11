// 给诊所的邮件模板（英文，美国 / 墨西哥诊所用）。前端起草、后端模拟回信、在线演示共用。

export const MAIL_KINDS = { progress: '问进展', request_docs: '要文件', send_docs: '发文件', other: '其他' };

// 必传文件的英文名（发给美国诊所用）。没列到的保留中文，发之前可以在正文里改。
export const DOC_EN = {
  AMH: 'AMH result', 'B 超和抽血结果': 'Ultrasound & bloodwork results', 'B 超报告': 'Ultrasound report', 'PGT 报告': 'PGT report',
  'beta 结果': 'Beta hCG results', 传染病: 'Infectious disease panel', 促排日程和用药单: 'Stimulation calendar & medication list',
  冷冻记录: 'Cryopreservation record', 冻卵数量报告: 'Egg freezing report (number of eggs)', 储存协议: 'Storage agreement',
  医疗clearance: 'Medical clearance', '医疗 clearance': 'Medical clearance', '心理 clearance': 'Psychological clearance', 心理报告: 'Psychological evaluation report',
  '法律 clearance': 'Legal clearance', 取卵报告: 'Egg retrieval report', 取卵确认: 'Retrieval confirmation', 取精记录: 'Sperm collection record',
  '取精确认或运单': 'Collection confirmation or shipping record', 周期日程: 'Cycle calendar', 周期记录: 'Cycle record', 复检报告: 'Repeat test results',
  移植报告: 'Embryo transfer report', 移植日程和用药单: 'Transfer calendar & medication list', '第 5–7 天胚胎报告': 'Day 5–7 embryo report',
  筛查报告: 'Screening report', 签好的处置表: 'Signed embryo disposition form', 精液分析: 'Semen analysis', 精液分析报告: 'Semen analysis report',
  胚胎储存协议: 'Embryo storage agreement', 诊所签收确认: 'Clinic receipt confirmation', 运单: 'Shipping record', 遗传筛查: 'Genetic screening',
  携带者筛查: 'Carrier screening', 诊所知情同意书: 'Clinic consent forms', 面诊记录: 'Consultation notes', 预约结果: 'Appointment results', 首次产检记录: 'First OB visit record',
  出院文件: 'Discharge documents', 出生通知: 'Birth notification', 签好的文件: 'Signed documents', 合同: 'Contract', 收据: 'Receipt',
  咨询记录中文摘要: 'Consultation summary', 报价单: 'Quote', 机构协议: 'Agency agreement', 价格单: 'Price list', 电汇凭证: 'Wire transfer receipt',
  护照或身份证件: 'Passport or ID', 机票: 'Flight itinerary', 酒店确认: 'Hotel confirmation', '捐精者资料（自己招募的或精子库）': 'Sperm donor profile (our own or sperm bank)', '精子库购买确认或取精安排': 'Sperm bank purchase confirmation or collection schedule', 精子库捐献者资料: 'Sperm bank donor profile',
  购买确认: 'Purchase confirmation', 代母偏好表: 'Surrogate preference form', 合作方的代母资料: 'Surrogate profile from partner agency',
  匹配通话记录: 'Match call notes', '代孕第 1 期电汇凭证': 'Surrogacy installment 1 wire receipt', 背景调查: 'Background check',
  代孕合同: 'Gestational carrier agreement', 健康险保单: 'Health insurance policy', 人寿险保单: 'Life insurance policy', 信托回执: 'Escrow receipt',
  代母行程: 'Surrogate travel itinerary', 月付凭证: 'Monthly payment receipt', 医院确认: 'Hospital confirmation', 出生计划: 'Birth plan',
  法院亲权令: 'Pre-birth / parentage order', 住宿确认: 'Lodging confirmation', 付款凭证: 'Payment receipt', 出生证认证副本: 'Certified birth certificate',
  海牙认证件: 'Apostilled documents', 宝宝护照: "Baby's passport", '最终对账单（余额为 0）': 'Final statement (zero balance)',
  发给客户的资料包: 'Client information package', 客户选择确认: 'Client selection confirmation', 预审问答: 'Pre-screening questionnaire',
  申请表: 'Application form', 照片: 'Photos', 面试记录: 'Interview notes', 面试录像: 'Interview recording', '捐献者档案 PDF': 'Donor profile (PDF)', 身份证件: 'Photo ID',
  核实结果: 'Verification results', 资料和报价: 'Profile and quote', 匹配单: 'Match sheet', 酒店: 'Hotel booking', 打针视频: 'Injection training video',
  回访记录: 'Follow-up notes', 补偿付款凭证: 'Compensation payment receipt', 捐献协议: 'Donor agreement', 分配单: 'Allocation sheet',
};
export const docEn = (label) => DOC_EN[label] || DOC_EN[String(label).replace(/\s+/g, '')] || label;

const sign = (sender) => `\n\nThank you,\n${sender}\nMeQilin Care Team`;
const list = (xs) => xs.map((x) => `  - ${x}`).join('\n');

/**
 * 起草一封邮件。ctx: { ref, patient, contact, sender, docs: [要的文件], files: [附件名] }
 * 返回 { subject, body }；主题里带编号 [MeQilin C0077]，诊所回信时一眼知道是谁。
 */
export function draftMail(kind, { ref, patient, contact, sender, docs = [], files = [] }) {
  const hi = `Hi ${contact || 'there'},\n\n`;
  const tag = `[MeQilin ${ref}]`;
  if (kind === 'progress') {
    return { subject: `${tag} Status update request – ${patient}`,
      body: `${hi}Could you please share the latest update for ${patient}?\n\nIn particular:\n  - current stage and any recent results\n  - the next appointment / key date\n  - medication instructions, if anything has changed\n  - anything you need from our side${sign(sender)}` };
  }
  if (kind === 'request_docs') {
    return { subject: `${tag} Document request – ${patient}`,
      body: `${hi}Could you please send us the following for ${patient}:\n\n${list(docs.length ? docs.map(docEn) : ['(please list)'])}\n\nYou can simply reply to this email with the files attached.${sign(sender)}` };
  }
  if (kind === 'send_docs') {
    return { subject: `${tag} Documents for ${patient}`,
      body: `${hi}Please find attached the following documents for ${patient}:\n\n${list(files.length ? files : ['(attachments)'])}\n\nPlease let us know if anything else is needed.${sign(sender)}` };
  }
  return { subject: `${tag} ${patient}`, body: `${hi}${sign(sender).trimStart()}` };
}

/** 看起来像用药 / 日程说明吗？是的话收信时自动交给 AI 解析成打针日历草稿 */
export const looksLikeInstruction = (text) =>
  /(instruction|protocol|medication|calendar|stim|injection|inject|dose|dosage|trigger|gonal|follistim|menopur|cetrotide|ganirelix|lupron|ovidrel|hcg|estrace|estradiol|progesterone|PIO|用药|打针|促排)/i.test(String(text || ''));
