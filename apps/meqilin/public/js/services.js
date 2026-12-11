// 美麒麟对客户的服务（ivf.meiqilin.com 首页、咨询表、员工的"咨询"列表共用）。中文 / English / Español。
// key 和案例类型一致的（freeze / own_egg_surrogacy / donor_egg_surrogacy），转成客户时直接建这种案例。

export const SITE_LANGS = [['zh', '中文'], ['en', 'English'], ['es', 'Español']];

export const SERVICES = [
  {
    key: 'freeze', icon: '❄',
    zh: { name: '冻卵', short: '把现在的卵子留给将来', body: '在美国合作诊所做促排和取卵，卵子玻璃化冷冻保存。我们安排检查、用药日历、出行和陪同，国内客服全程中文跟进。', points: ['术前检查和方案', '打针日历和提醒', '取卵周期陪同', '长期冷冻保存'] },
    en: { name: 'Egg freezing', short: 'Keep today’s eggs for tomorrow', body: 'Stimulation and retrieval at a partner clinic in the U.S., with eggs vitrified and stored. We handle testing, the medication calendar, travel and on-site support.', points: ['Pre-cycle testing and plan', 'Medication calendar and reminders', 'Retrieval-cycle support', 'Long-term storage'] },
    es: { name: 'Congelación de óvulos', short: 'Guarde hoy sus óvulos para mañana', body: 'Estimulación y extracción en una clínica asociada en EE. UU., con vitrificación y almacenamiento. Coordinamos estudios, calendario de medicamentos, viaje y acompañamiento.', points: ['Estudios y plan previos', 'Calendario y recordatorios de medicamentos', 'Acompañamiento en el ciclo', 'Almacenamiento a largo plazo'] },
  },
  {
    key: 'own_egg_surrogacy', icon: '◎',
    zh: { name: '自卵 + 代孕', short: '用自己的卵子，由代母孕育', body: '准妈妈本人取卵、做胚胎，经过筛查匹配合适的代母完成移植和怀孕。法律、信托付款、医院和宝宝回家的手续一站式安排。', points: ['取卵和胚胎培养（可做 PGT）', '代母筛查和匹配', '法律合同和信托付款', '出生、证件和回家'] },
    en: { name: 'Own eggs + surrogacy', short: 'Your eggs, carried by a gestational surrogate', body: 'We retrieve your eggs and create embryos, then match you with a screened gestational surrogate for transfer and pregnancy. Legal, escrow, hospital and going-home steps are coordinated end to end.', points: ['Retrieval and embryo culture (PGT available)', 'Surrogate screening and matching', 'Legal contracts and escrow', 'Birth, documents and going home'] },
    es: { name: 'Óvulos propios + gestación subrogada', short: 'Sus óvulos, gestados por una gestante', body: 'Extraemos sus óvulos y creamos embriones; luego la emparejamos con una gestante evaluada para la transferencia y el embarazo. Coordinamos lo legal, el fideicomiso, el hospital y el regreso a casa.', points: ['Extracción y cultivo de embriones (PGT disponible)', 'Evaluación y match con la gestante', 'Contratos legales y fideicomiso', 'Nacimiento, documentos y regreso'] },
  },
  {
    key: 'donor_egg_surrogacy', icon: '✿',
    zh: { name: '捐卵 + 代孕', short: '从捐卵者库选择，由代母孕育', body: '签约后在客户门户的捐卵者库里看去身份化的档案（学历、身高、血型、自我介绍等），选定后安排捐卵周期，胚胎由代母孕育。', points: ['捐卵者档案和匹配', '捐卵者医疗、心理、法律筛查', '胚胎培养和代母移植', '全程进度和文件在线查看'] },
    en: { name: 'Donor eggs + surrogacy', short: 'Choose an egg donor; a surrogate carries', body: 'After signing, browse de-identified donor profiles in your client portal (education, height, blood type, personal essay and more). Once you choose, we run the donation cycle and a gestational surrogate carries the pregnancy.', points: ['Donor profiles and matching', 'Donor medical, psychological and legal screening', 'Embryo culture and surrogate transfer', 'Progress and documents online'] },
    es: { name: 'Óvulos donados + gestación subrogada', short: 'Elija una donante; una gestante lleva el embarazo', body: 'Tras la firma, vea perfiles anónimos de donantes en su portal (estudios, estatura, tipo de sangre, ensayo personal y más). Al elegir, coordinamos el ciclo de donación y una gestante lleva el embarazo.', points: ['Perfiles de donantes y match', 'Evaluación médica, psicológica y legal de la donante', 'Cultivo de embriones y transferencia', 'Avance y documentos en línea'] },
  },
  {
    key: 'donor_sperm_surrogacy', icon: '◇',
    zh: { name: '捐精 + 代孕', short: '用捐精者的精子，由代母孕育', body: '适合单身女性、两位女性伴侣，或男方无法提供精子的家庭。准妈妈取卵，和捐精者的精子做成胚胎，由代母孕育。捐精者可以从我们自己招募的捐精者或美国精子库中挑选，法律、信托付款和回家手续一站式安排。', points: ['协助挑选捐精者', '取卵和胚胎培养（可做 PGT）', '代母筛查和匹配', '法律合同和信托付款'] },
    en: { name: 'Donor sperm + surrogacy', short: 'Donor sperm, carried by a gestational surrogate', body: 'For single women, two-mom families, or couples who need donor sperm. Your eggs are fertilized with donor sperm and a gestational surrogate carries. Choose from donors we recruit ourselves or a U.S. sperm bank; we handle legal, escrow and going-home logistics.', points: ['Help choosing a sperm donor', 'Egg retrieval and embryo culture (optional PGT)', 'Surrogate screening and matching', 'Legal agreements and escrow'] },
    es: { name: 'Esperma donado + gestación subrogada', short: 'Esperma de donante, gestado por una gestante', body: 'Para mujeres solteras, parejas de dos mujeres o parejas que necesitan esperma de donante. Sus óvulos se fecundan con esperma donado y una gestante lleva el embarazo. Puede elegir entre nuestros propios donantes o un banco de esperma de EE. UU.; coordinamos lo legal, el fideicomiso y el regreso.', points: ['Ayuda para elegir donante', 'Extracción y cultivo de embriones (PGT opcional)', 'Evaluación y match con la gestante', 'Contratos y fideicomiso'] },
  },
  {
    key: 'consult', icon: '?',
    zh: { name: '还不确定 / 先聊聊', short: '说说您的情况，我们给建议', body: '年龄、之前的检查和试管经历、有没有冻好的卵子或胚胎——约一次会议，顾问帮您看哪条路合适、大概多长时间和费用。', points: ['一对一会议（视频、微信或电话）', '看已有的检查报告', '方案、时间和费用说明'] },
    en: { name: 'Not sure yet', short: 'Tell us where you are; we’ll suggest a path', body: 'Age, past tests and IVF, any frozen eggs or embryos — book a meeting and an advisor will walk you through the options, timeline and costs.', points: ['One-on-one meeting (video, WeChat or phone)', 'Review of existing reports', 'Plan, timeline and cost overview'] },
    es: { name: 'Aún no estoy segura/o', short: 'Cuéntenos su situación y le orientamos', body: 'Edad, estudios y FIV previos, óvulos o embriones congelados: agende una reunión y una asesora le explicará opciones, tiempos y costos.', points: ['Reunión individual (video, WeChat o teléfono)', 'Revisión de estudios previos', 'Plan, tiempos y costos'] },
  },
];

export const SERVICE = Object.fromEntries(SERVICES.map((s) => [s.key, s]));
export const SERVICE_KEYS = SERVICES.map((s) => s.key);
export const CASE_SERVICE_KEYS = ['freeze', 'own_egg_surrogacy', 'donor_egg_surrogacy'];
// 网站上的服务 → 内部案例类型：捐精 + 代孕就是"自卵 + 代孕"案例，精子来源设为捐精
export const SERVICE_CASE = { donor_sperm_surrogacy: { case_type: 'own_egg_surrogacy', settings: { sperm_source: 'donor' } } };
/** 按咨询里勾的服务推一个案例类型和设置（员工转客户时的默认） */
export function caseFromServices(services = []) {
  for (const k of services) {
    if (CASE_SERVICE_KEYS.includes(k)) return { case_type: k, settings: {} };
    if (SERVICE_CASE[k]) return { ...SERVICE_CASE[k], settings: { ...SERVICE_CASE[k].settings } };
  }
  return null;
}
export const MEETING_METHODS = ['zoom', 'wechat', 'phone'];
export const INQUIRY_STATUS = { new: '新咨询', contacted: '已联系', scheduled: '已约会议', converted: '已转客户', closed: '已关闭' };
export const METHOD_ZH = { zoom: 'Zoom 视频', wechat: '微信视频', phone: '电话' };
