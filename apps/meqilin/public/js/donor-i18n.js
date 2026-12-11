// 捐献者门户里系统给的中文（步骤名、要传的文件、周期状态）→ 捐献者的语言。
// 步骤按模板 key 认（src/templates/modules.js 的 donorOnboarding / eggCycle / spermCycle），文件按名字认。
// 不在表里的（员工自己加的步骤、文件）原样显示。中文就用系统里的原文。

export const DONOR_LANGS = [['en', 'English'], ['es', 'Español'], ['zh', '中文']];

const STEPS = {
  // 建档
  prescreen: ['Pre-screening', 'Preselección'],
  application: ['Full application', 'Solicitud completa'],
  interview: ['Video interview', 'Entrevista por video'],
  donor_profile: ['Donor profile', 'Perfil de donante'],
  verify: ['Identity check', 'Verificación de identidad'],
  benefits: ['Benefits & donor agreement', 'Beneficios y acuerdo de donación'],
  // 捐卵周期
  recommend: ['Shared with intended parents', 'Presentada a los futuros padres'],
  match_confirm: ['Match confirmed', 'Match confirmado'],
  medical: ['Medical screening', 'Evaluación médica'],
  psych: ['Psychological evaluation', 'Evaluación psicológica'],
  legal: ['Legal', 'Legal'],
  cycle_schedule: ['Cycle calendar', 'Calendario del ciclo'],
  donor_trip: ['Travel', 'Viaje'],
  stim_appts: ['Monitoring visits (4–5)', 'Citas de monitoreo (4–5)'],
  first_shot: ['First injection', 'Primera inyección'],
  egg_retrieval: ['Egg retrieval', 'Extracción de óvulos'],
  followup: ['Follow-up check', 'Seguimiento'],
  cycle_records: ['Clinic cycle records', 'Registros del ciclo'],
  // 捐精周期
  semen_analysis: ['Initial semen analysis', 'Análisis de semen inicial'],
  sperm_screening: ['Physical, infectious disease & genetic screening', 'Examen físico, infecciosas y genético'],
  sperm_psych: ['Psychological evaluation', 'Evaluación psicológica'],
  sperm_agreement: ['Donor agreement', 'Acuerdo de donación'],
  collections: ['Collections & freezing', 'Donaciones y congelación'],
  retest: ['Quarantine retest & release', 'Nueva prueba y liberación'],
  allocate: ['Allocation', 'Asignación'],
};

const DOCS = {
  预审问答: ['Pre-screening answers', 'Respuestas de preselección'],
  申请表: ['Application form', 'Formulario de solicitud'],
  照片: ['Photos', 'Fotos'],
  面试录像: ['Interview recording', 'Grabación de la entrevista'],
  面试记录: ['Interview notes', 'Notas de la entrevista'],
  '捐献者档案 PDF': ['Donor profile (PDF)', 'Perfil de donante (PDF)'],
  身份证件: ['Photo ID', 'Identificación con foto'],
  核实结果: ['Verification result', 'Resultado de verificación'],
  签好的文件: ['Signed documents', 'Documentos firmados'],
  资料和报价: ['Profile & quote', 'Perfil y cotización'],
  匹配单: ['Match form', 'Formulario de match'],
  诊所签收确认: ['Clinic confirmation', 'Confirmación de la clínica'],
  AMH: ['AMH', 'AMH'],
  传染病: ['Infectious disease tests', 'Pruebas de enfermedades infecciosas'],
  遗传筛查: ['Genetic screening', 'Prueba genética'],
  心理报告: ['Psychological report', 'Informe psicológico'],
  合同: ['Contract', 'Contrato'],
  '法律 clearance': ['Legal clearance', 'Aprobación legal'],
  周期日程: ['Cycle calendar', 'Calendario del ciclo'],
  机票: ['Flight tickets', 'Boletos de avión'],
  酒店: ['Hotel', 'Hotel'],
  预约结果: ['Appointment results', 'Resultados de las citas'],
  打针视频: ['Injection video', 'Video de la inyección'],
  取卵确认: ['Retrieval confirmation', 'Confirmación de la extracción'],
  回访记录: ['Follow-up notes', 'Notas de seguimiento'],
  周期记录: ['Cycle records', 'Registros del ciclo'],
  精液分析报告: ['Semen analysis report', 'Informe de análisis de semen'],
  筛查报告: ['Screening report', 'Informe de evaluación'],
  捐献协议: ['Donor agreement', 'Acuerdo de donación'],
  取精记录: ['Collection log', 'Registro de donaciones'],
  复检报告: ['Retest report', 'Informe de nueva prueba'],
  分配单: ['Allocation form', 'Formulario de asignación'],
  运单: ['Shipping record', 'Guía de envío'],
  报销凭证: ['Receipts', 'Recibos'],
  行程单: ['Itinerary', 'Itinerario'],
};

const CYCLE = {
  Proposed: ['Proposed', 'Propuesto', '待确认'], Matched: ['Matched', 'Con match', '已匹配'], Cleared: ['Cleared', 'Aprobada', '筛查通过'],
  'In Cycle': ['In cycle', 'En ciclo', '周期中'], Retrieved: ['Retrieved', 'Extracción hecha', '已取卵'], Closed: ['Closed', 'Cerrado', '已结束'],
  Collecting: ['Collecting', 'En donaciones', '取精中'], Quarantine: ['Quarantine', 'Cuarentena', '检疫期'], Released: ['Released', 'Liberado', '已放行'],
};

const pick = (row, lang) => (row ? row[lang === 'es' ? 1 : 0] : null);

/** 步骤名：s 带 key 和 name（中文原文） */
export const stepName = (s, lang) => (lang === 'zh' ? s.name : pick(STEPS[s.key], lang) || s.name);
/** 要传的文件名（label 是系统里的中文，上传时仍然用原文，归档才对得上） */
export const docName = (label, lang) => (lang === 'zh' ? label : pick(DOCS[label], lang) || label);
export const cycleStatus = (st, lang) => (CYCLE[st] ? CYCLE[st][{ en: 0, es: 1, zh: 2 }[lang]] : st);
