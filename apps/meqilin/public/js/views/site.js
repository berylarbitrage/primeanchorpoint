// 给客户看的网站（ivf.meiqilin.com），中文 / English / Español 可切换，不用登录：
//   /                 首页：服务、流程、捐卵者库预览、常见问题预览
//   /services[/key]   服务总览、每项服务详情（适合谁、流程和通常时间、包含什么、要准备什么、费用组成、常见问题）
//   /profiles[/code]  捐卵者库（去身份化档案）和单个档案；"问问这位"带编号去约会议
//   /costs /faq /about
//   /consult[/key | /donor/<code>]  填信息、选顾问的空闲时段（或提自己方便的时间）约会议
//   /consult/s/<token> 私人状态页：看进度、会议链接，改时间或取消（链接只在提交后和确认邮件里给访客）
// 已签约客户点"客户登录"进 /portal；想当捐献者的去 donor.meiqilin.com。
import { api } from '../api.js';
import { esc, toast, zonedToIso } from '../ui.js';
import { currentPath, go } from '../router.js';
import { COUNTRY_LIST, LANGUAGES } from '../intl.js';
import { SERVICES, SERVICE, SITE_LANGS, MEETING_METHODS } from '../services.js';
import { DETAIL, FAQ, COSTS, ABOUT } from '../site-content.js';
import { tv } from '../public-donor.js';

const RECRUIT = 'https://donor.meiqilin.com';
const LANG_KEY = 'mq_site_lang';
const LOCALE = { zh: 'zh-CN', en: 'en-US', es: 'es-MX' };

const T = {
  zh: {
    title: '美麒麟 · 冻卵、试管与代孕', signin: '客户登录', menu: '菜单',
    nav: { services: '服务', profiles: '捐卵者库', costs: '费用与付款', faq: '常见问题', about: '关于我们', consult: '约会议' },
    heroEyebrow: '美国生殖服务 · 中文全程陪伴', heroTitle: '把每一步，都安排妥当', heroBody: '冻卵、自卵或捐卵加代孕。国内客服和美国团队看同一份档案，检查、打针、出行、法律和付款，每一步您都在线看得到。',
    heroCta: '约一次免费咨询', heroCta2: '看服务', heroNote: '第一次咨询不收费 · Zoom / 微信视频 / 电话',
    servicesTitle: '我们的服务', servicesBody: '每位客户一份档案，一位顾问从咨询跟到宝宝回家。', more: '了解详情', ask: '就这个约会议',
    howTitle: '从咨询到回家', how: [['咨询', '一对一会议，说说您的情况和打算'], ['方案', '顾问给出诊所、时间和费用建议'], ['签约', '合同、信托付款，开通客户门户'], ['匹配与检查', '捐卵者、代母匹配，各项检查'], ['周期', '打针日历、取卵、移植，在线看进度'], ['回家', '出生、证件、宝宝回家']],
    whyTitle: '为什么选美麒麟', why: [['一份档案', '国内客服和美国团队看到的是同一份最新信息，不用反复问。'], ['进度在线看', '客户门户里有进度、打针日历、文件，打完针拍照上传。'], ['中文、英文、西语', '和您、诊所、捐献者都用对方的语言沟通。']],
    portalTitle: '签约以后，您在手机上就能看到', portal: [['进度和待办', '现在到哪一步、下一步要做什么、需要您上传什么'], ['打针日历', '每天的药和剂量，到点提醒，打完拍照'], ['报告和文件', '检查报告、合同、付款凭证，按类整理'], ['会议', '和顾问约会议，会议链接和记录都在这里']],
    libTitle: '捐卵者库', libBody: '去身份化的档案：年龄、身高、血型、族裔、学历和自我介绍。照片和更详细的资料在匹配阶段提供。', libAll: '看全部档案',
    faqTitle: '常见问题', faqAll: '看全部问题',
    donorBand: '想成为捐卵者或捐精者？', donorLink: '去捐献者网站',
    footer: '美麒麟 MeQilin', staff: '员工系统', footNote: '本网站内容仅供一般了解，不构成医疗或法律建议；具体方案以医生、律师和合同为准。',
    servicesPage: '服务', servicesLead: '先看看哪种适合您；拿不准的话，约一次会议，我们帮您一起看。',
    compare: { title: '大概的时间', cols: ['服务', '来美国', '通常时长'], rows: { freeze: ['1 次，2–3 周', '咨询到取卵 1–3 个月'], own_egg_surrogacy: ['取卵 1 次 + 出生 1 次', '签约到出生约 1.5–2 年'], donor_egg_surrogacy: ['通常只在出生时', '签约到出生约 1.5–2 年'], consult: ['不用', '一次会议约 30 分钟'] }, note: '以上是常见范围，实际以诊所方案和匹配情况为准。' },
    who: '适合谁', steps: '流程和通常时间', total: '整体时间', included: '我们负责', prepare: '您需要准备', costParts: '费用包含哪些', costLink: '费用和付款方式', sfaq: '常见问题', other: '其他服务', bookThis: '约会议聊聊这个',
    profilesLead: '这里是目前可以匹配的捐卵者（去身份化）。看中了可以直接约会议，顾问会提供照片和更详细的资料。',
    filters: { all: '全部', blood: '血型', edu: '学历', proven: '有过成功捐献', age: '年龄', reset: '清除筛选' },
    pf: { age: '年龄', height_cm: '身高', blood: '血型', ethnicity: '族裔', eyes: '眼睛', hair: '头发', education: '学历', region: '所在州', bio: '自我介绍' },
    yrs: (n) => `${n} 岁`, cm: (n) => `${n} cm`, proven: '有过成功捐献', view: '查看档案', askDonor: '问问这位捐卵者', backLib: '← 捐卵者库', noProfiles: '暂时没有符合条件的档案', notFound: '这份档案已经下架或不存在。',
    profileNote: '照片、病史、家族史等更详细的资料，在匹配阶段按捐卵者同意的范围提供。"有过成功捐献"表示之前的周期有过怀孕记录，不代表您周期的结果。',
    formTitle: '约一次免费咨询', formBody: '填一下您的情况，选一个顾问的空闲时间。提交后马上能看到预约状态，留了邮箱的话会收到确认邮件。信息只用于这次咨询。',
    s1: '您想了解', s2: '您的信息', s3: '您的情况（选填）', s4: '约会议',
    name_zh: '中文姓名', en_first: '英文名（护照）', en_last: '英文姓（护照）', sex: '称呼', female: '女士', male: '先生', country: '所在国家 / 地区', languages: '沟通语言（可多选）',
    email: '邮箱（收确认邮件）', phone: '电话（带国家区号）', wechat: '微信号', whatsapp: 'WhatsApp', contactHint: '邮箱、电话、微信至少填一个',
    age: '年龄', ivf_before: '做过试管吗', yes: '做过', no: '没有', frozen: '已经冻好的', none: '没有', eggs: '卵子', embryos: '胚胎',
    start: '打算什么时候开始', asap: '越快越好', m3: '3 个月内', m6: '半年内', later: '还早，先了解', note: '想说的话', notePh: '比如之前的检查结果、特别关心的问题',
    method: '会议方式', methods: { zoom: 'Zoom 视频', wechat: '微信视频', phone: '电话' }, tz: '您的时区', topic: '想聊什么',
    pickSlot: '选一个时间（按您的时区显示，每次约 30 分钟）', loadingSlots: '正在加载顾问的空闲时间…', noSlots: '最近两周顾问的时间都约满了，请在下面提几个您方便的时间。',
    chosen: '已选', noneFit: '这些时间都不合适？', propose: '我自己提几个时间', backToSlots: '← 回到顾问的空闲时间', slots: '方便的时间（最多 3 个）', anyTime: '什么时候都行，顾问来约',
    aboutDonor: (c) => `想了解捐卵者 ${c}`,
    consent: '我同意美麒麟用这些信息联系我，安排这次咨询。', submit: '提交预约', sending: '提交中…',
    doneTitle: '预约好了，谢谢！', doneRef: (ref) => `咨询编号 ${ref}`, doneSlot: '您选的时间', doneAsk: '顾问会在 1 个工作日内通过您留的联系方式确认时间。', doneMail: '确认邮件已发到您的邮箱，里面有下面这个链接。',
    statusLink: '查看预约、改时间或取消', keepLink: '请收藏这个链接：它是您查看这次预约的唯一入口。', back: '回到首页', again: '再填一份',
    stTitle: '我的预约', stSteps: ['已收到', '顾问确认', '会议已排好'], st: { new: '已收到，顾问会尽快联系您确认', contacted: '顾问已经联系过您', converted: '顾问已经在为您准备', scheduled: '会议已排好', closed: '这次预约已结束' },
    stCancelled: '您已取消这次预约。需要的话可以重新约。', stWhen: '会议时间', stAsk: '您提的时间', stAny: '时间由顾问和您约', stJoin: '进入会议', stPass: '密码', stMethod: '会议方式', stServices: '咨询内容',
    reschedule: '改时间', cancel: '取消预约', cancelSure: '确定取消这次预约吗？', cancelled: '已取消', saved: '时间已改好', locked: '会议已经排好了，需要改时间请直接联系您的顾问。', newBooking: '重新约',
    stNotFound: '找不到这个预约。链接可能不完整，请用确认邮件里的链接打开。',
    costsCta: '按我的情况了解费用', faqLead: '找不到您的问题？约会议直接问顾问。', aboutCta: '约一次会议认识我们',
    errors: { name: '请填中文姓名，或英文名和姓', email: '邮箱格式不对', phone: '电话号码不对，请带上国家区号', contact: '邮箱、电话、微信至少填一个', services: '请选至少一项服务', meeting_method: '请选会议方式', meeting_time: '请选一个顾问的时间，或者自己提时间 / 勾"什么时候都行"', slot_taken: '这个时间刚被别人约走了，请换一个', rate: '提交太频繁了，请过一会儿再试', consent: '请勾选同意', not_found: '找不到这个预约', locked: '会议已经排好了，需要改时间请直接联系您的顾问' },
  },
  en: {
    title: 'MeQilin · Egg freezing, IVF & surrogacy', signin: 'Client sign-in', menu: 'Menu',
    nav: { services: 'Services', profiles: 'Egg donors', costs: 'Costs', faq: 'FAQ', about: 'About', consult: 'Book a meeting' },
    heroEyebrow: 'U.S. fertility care · Guided in your language', heroTitle: 'Every step, taken care of', heroBody: 'Egg freezing, own-egg or donor-egg surrogacy. Our team in China and the U.S. works from one shared file — testing, medications, travel, legal and payments, all visible to you online.',
    heroCta: 'Book a free consultation', heroCta2: 'See services', heroNote: 'First consultation is free · Zoom / WeChat video / phone',
    servicesTitle: 'Our services', servicesBody: 'One file per family, and one advisor from first call to going home.', more: 'Learn more', ask: 'Ask about this',
    howTitle: 'From first call to going home', how: [['Consult', 'A one-on-one meeting about your situation and goals'], ['Plan', 'Clinic, timeline and cost recommendations'], ['Sign', 'Contracts, escrow and your client portal'], ['Match & test', 'Donor and surrogate matching, all testing'], ['Cycle', 'Medication calendar, retrieval, transfer — tracked online'], ['Home', 'Birth, documents and going home']],
    whyTitle: 'Why MeQilin', why: [['One file', 'Everyone on our team sees the same up-to-date information.'], ['Progress online', 'Your portal shows progress, the medication calendar and documents.'], ['Chinese, English, Spanish', 'We talk with you, clinics and donors in their own language.']],
    portalTitle: 'After signing, on your phone you’ll see', portal: [['Progress & to-dos', 'Where things stand, what’s next, what to upload'], ['Medication calendar', 'Daily medications and doses, reminders, a photo after each'], ['Reports & documents', 'Test reports, contracts and receipts, organized'], ['Meetings', 'Book time with your advisor; links and notes in one place']],
    libTitle: 'Egg donor library', libBody: 'De-identified profiles: age, height, blood type, ethnicity, education and a personal essay. Photos and more detail are shared during matching.', libAll: 'See all profiles',
    faqTitle: 'Common questions', faqAll: 'See all questions',
    donorBand: 'Interested in becoming an egg or sperm donor?', donorLink: 'Visit our donor site',
    footer: 'MeQilin', staff: 'Staff', footNote: 'This site is for general information and is not medical or legal advice; your physician, attorney and contract govern your plan.',
    servicesPage: 'Services', servicesLead: 'See which path may fit you. Not sure? Book a meeting and we’ll look at it together.',
    compare: { title: 'Typical timing', cols: ['Service', 'Trips to the U.S.', 'Usual duration'], rows: { freeze: ['1 trip, 2–3 weeks', '1–3 months from consult to retrieval'], own_egg_surrogacy: ['Retrieval + birth', 'About 1.5–2 years from signing to birth'], donor_egg_surrogacy: ['Usually only the birth', 'About 1.5–2 years from signing to birth'], consult: ['None', 'About a 30-minute meeting'] }, note: 'Common ranges only; your clinic’s plan and matching determine the actual timeline.' },
    who: 'Who it’s for', steps: 'Steps and typical timing', total: 'Overall', included: 'What we handle', prepare: 'What to prepare', costParts: 'What the cost includes', costLink: 'Costs and how payment works', sfaq: 'Questions', other: 'Other services', bookThis: 'Book a meeting about this',
    profilesLead: 'Donors currently available for matching (de-identified). If someone stands out, book a meeting and your advisor will share photos and more detail.',
    filters: { all: 'All', blood: 'Blood type', edu: 'Education', proven: 'Previous successful donation', age: 'Age', reset: 'Clear filters' },
    pf: { age: 'Age', height_cm: 'Height', blood: 'Blood type', ethnicity: 'Ethnicity', eyes: 'Eyes', hair: 'Hair', education: 'Education', region: 'State', bio: 'In her words' },
    yrs: (n) => `${n} yrs`, cm: (n) => `${n} cm (${Math.floor(n / 30.48)}′${Math.round((n / 2.54) % 12)}″)`, proven: 'Previous successful donation', view: 'View profile', askDonor: 'Ask about this donor', backLib: '← Donor library', noProfiles: 'No profiles match these filters', notFound: 'This profile is no longer available.',
    profileNote: 'Photos, medical and family history are shared during matching, within what the donor has consented to. “Previous successful donation” means a prior cycle resulted in a pregnancy; it does not predict your outcome.',
    formTitle: 'Book a free consultation', formBody: 'Tell us a little about yourself and pick an open advisor time. You’ll see your booking right away, and a confirmation email if you leave one. Your information is used only for this consultation.',
    s1: 'What you’re interested in', s2: 'About you', s3: 'Your situation (optional)', s4: 'Meeting',
    name_zh: 'Chinese name (if any)', en_first: 'First name', en_last: 'Last name', sex: 'Title', female: 'Ms.', male: 'Mr.', country: 'Country / region', languages: 'Languages (choose any)',
    email: 'Email (for confirmation)', phone: 'Phone (with country code)', wechat: 'WeChat ID', whatsapp: 'WhatsApp', contactHint: 'At least one of email, phone or WeChat',
    age: 'Age', ivf_before: 'Done IVF before?', yes: 'Yes', no: 'No', frozen: 'Already frozen', none: 'None', eggs: 'Eggs', embryos: 'Embryos',
    start: 'When would you like to start?', asap: 'As soon as possible', m3: 'Within 3 months', m6: 'Within 6 months', later: 'Just exploring', note: 'Anything else', notePh: 'Past test results, questions you care about…',
    method: 'How to meet', methods: { zoom: 'Zoom video', wechat: 'WeChat video', phone: 'Phone' }, tz: 'Your time zone', topic: 'What would you like to talk about?',
    pickSlot: 'Pick a time (shown in your time zone, about 30 minutes)', loadingSlots: 'Loading open advisor times…', noSlots: 'Our advisors are fully booked for the next two weeks — please suggest times below.',
    chosen: 'Selected', noneFit: 'None of these work?', propose: 'Suggest my own times', backToSlots: '← Back to open times', slots: 'Times that work (up to 3)', anyTime: 'Any time — have an advisor suggest one',
    aboutDonor: (c) => `Interested in donor ${c}`,
    consent: 'I agree that MeQilin may contact me about this consultation.', submit: 'Book', sending: 'Sending…',
    doneTitle: 'You’re booked — thank you!', doneRef: (ref) => `Reference ${ref}`, doneSlot: 'Your time', doneAsk: 'An advisor will confirm a time within one business day.', doneMail: 'A confirmation email with the link below is on its way.',
    statusLink: 'View, reschedule or cancel', keepLink: 'Please bookmark this link — it is the only way to view this booking.', back: 'Back to home', again: 'Book another',
    stTitle: 'My booking', stSteps: ['Received', 'Advisor confirms', 'Meeting set'], st: { new: 'Received — an advisor will confirm shortly', contacted: 'Your advisor has reached out', converted: 'Your advisor is preparing', scheduled: 'Your meeting is set', closed: 'This booking is closed' },
    stCancelled: 'You cancelled this booking. You’re welcome to book again.', stWhen: 'Meeting time', stAsk: 'Times you suggested', stAny: 'Your advisor will suggest a time', stJoin: 'Join meeting', stPass: 'Passcode', stMethod: 'How', stServices: 'Topic',
    reschedule: 'Reschedule', cancel: 'Cancel booking', cancelSure: 'Cancel this booking?', cancelled: 'Cancelled', saved: 'Time updated', locked: 'Your meeting is set — please contact your advisor to change it.', newBooking: 'Book again',
    stNotFound: 'We couldn’t find this booking. The link may be incomplete — please open it from your confirmation email.',
    costsCta: 'Get an estimate for my situation', faqLead: 'Don’t see your question? Ask an advisor in a meeting.', aboutCta: 'Book a meeting to meet us',
    errors: { name: 'Please enter your first and last name', email: 'That email doesn’t look right', phone: 'Please check the phone number and include the country code', contact: 'Please give at least one of email, phone or WeChat', services: 'Please choose at least one service', meeting_method: 'Please choose how to meet', meeting_time: 'Please pick an open time, or suggest times / tick “Any time”', slot_taken: 'That time was just taken — please pick another', rate: 'Too many requests — please try again later', consent: 'Please tick the consent box', not_found: 'Booking not found', locked: 'Your meeting is set — please contact your advisor to change it' },
  },
  es: {
    title: 'MeQilin · Congelación de óvulos, FIV y gestación subrogada', signin: 'Acceso clientes', menu: 'Menú',
    nav: { services: 'Servicios', profiles: 'Donantes', costs: 'Costos', faq: 'Preguntas', about: 'Nosotros', consult: 'Agendar' },
    heroEyebrow: 'Fertilidad en EE. UU. · En su idioma', heroTitle: 'Cada paso, bien atendido', heroBody: 'Congelación de óvulos, gestación subrogada con óvulos propios o donados. Nuestro equipo en China y EE. UU. trabaja con un solo expediente: estudios, medicamentos, viaje, trámites legales y pagos, todo visible en línea.',
    heroCta: 'Agendar consulta gratuita', heroCta2: 'Ver servicios', heroNote: 'La primera consulta es gratuita · Zoom / WeChat / teléfono',
    servicesTitle: 'Nuestros servicios', servicesBody: 'Un expediente por familia y una asesora desde la primera llamada hasta el regreso a casa.', more: 'Ver detalles', ask: 'Preguntar por esto',
    howTitle: 'De la primera llamada al regreso a casa', how: [['Consulta', 'Reunión individual sobre su situación y metas'], ['Plan', 'Clínica, tiempos y costos recomendados'], ['Firma', 'Contratos, fideicomiso y su portal'], ['Match y estudios', 'Match con donante y gestante, estudios'], ['Ciclo', 'Calendario de medicamentos, extracción, transferencia'], ['Casa', 'Nacimiento, documentos y regreso']],
    whyTitle: 'Por qué MeQilin', why: [['Un expediente', 'Todo el equipo ve la misma información actualizada.'], ['Avance en línea', 'Su portal muestra el avance, el calendario de medicamentos y documentos.'], ['Chino, inglés, español', 'Hablamos con usted, las clínicas y las donantes en su idioma.']],
    portalTitle: 'Tras la firma, desde su celular verá', portal: [['Avance y pendientes', 'En qué etapa va, qué sigue y qué subir'], ['Calendario de medicamentos', 'Dosis diarias, recordatorios y foto tras cada una'], ['Informes y documentos', 'Estudios, contratos y comprobantes, ordenados'], ['Reuniones', 'Agende con su asesora; enlaces y notas en un solo lugar']],
    libTitle: 'Biblioteca de donantes', libBody: 'Perfiles anónimos: edad, estatura, tipo de sangre, origen, estudios y un ensayo personal. Las fotos y más detalles se comparten durante el match.', libAll: 'Ver todos los perfiles',
    faqTitle: 'Preguntas frecuentes', faqAll: 'Ver todas',
    donorBand: '¿Le interesa ser donante de óvulos o de esperma?', donorLink: 'Visite nuestro sitio de donantes',
    footer: 'MeQilin', staff: 'Personal', footNote: 'Este sitio es informativo y no constituye consejo médico ni legal; su plan lo determinan su médico, su abogado y su contrato.',
    servicesPage: 'Servicios', servicesLead: 'Vea qué camino le puede convenir. ¿No está segura/o? Agende una reunión y lo vemos juntos.',
    compare: { title: 'Tiempos habituales', cols: ['Servicio', 'Viajes a EE. UU.', 'Duración habitual'], rows: { freeze: ['1 viaje, 2–3 semanas', '1–3 meses de la consulta a la extracción'], own_egg_surrogacy: ['Extracción + nacimiento', 'Alrededor de 1.5–2 años de la firma al nacimiento'], donor_egg_surrogacy: ['Normalmente solo el nacimiento', 'Alrededor de 1.5–2 años de la firma al nacimiento'], consult: ['Ninguno', 'Una reunión de unos 30 minutos'] }, note: 'Rangos habituales; el plan de la clínica y el match determinan los tiempos reales.' },
    who: 'Para quién', steps: 'Pasos y tiempos habituales', total: 'En total', included: 'De qué nos encargamos', prepare: 'Qué preparar', costParts: 'Qué incluye el costo', costLink: 'Costos y forma de pago', sfaq: 'Preguntas', other: 'Otros servicios', bookThis: 'Agendar reunión sobre esto',
    profilesLead: 'Donantes disponibles para match (perfiles anónimos). Si alguna le interesa, agende una reunión y su asesora le compartirá fotos y más detalles.',
    filters: { all: 'Todas', blood: 'Tipo de sangre', edu: 'Estudios', proven: 'Donación previa exitosa', age: 'Edad', reset: 'Quitar filtros' },
    pf: { age: 'Edad', height_cm: 'Estatura', blood: 'Tipo de sangre', ethnicity: 'Origen', eyes: 'Ojos', hair: 'Cabello', education: 'Estudios', region: 'Estado', bio: 'En sus palabras' },
    yrs: (n) => `${n} años`, cm: (n) => `${n} cm`, proven: 'Donación previa exitosa', view: 'Ver perfil', askDonor: 'Preguntar por esta donante', backLib: '← Biblioteca de donantes', noProfiles: 'Ningún perfil coincide con los filtros', notFound: 'Este perfil ya no está disponible.',
    profileNote: 'Las fotos y la historia médica y familiar se comparten durante el match, dentro de lo que la donante autorizó. “Donación previa exitosa” significa que un ciclo anterior resultó en embarazo; no predice su resultado.',
    formTitle: 'Agendar una consulta gratuita', formBody: 'Cuéntenos un poco sobre usted y elija un horario libre de una asesora. Verá su reserva enseguida y, si deja su correo, recibirá una confirmación. Sus datos solo se usan para esta consulta.',
    s1: 'Qué le interesa', s2: 'Sus datos', s3: 'Su situación (opcional)', s4: 'Reunión',
    name_zh: 'Nombre en chino (si aplica)', en_first: 'Nombre', en_last: 'Apellido', sex: 'Tratamiento', female: 'Sra.', male: 'Sr.', country: 'País / región', languages: 'Idiomas (puede elegir varios)',
    email: 'Correo (para la confirmación)', phone: 'Teléfono (con código de país)', wechat: 'WeChat', whatsapp: 'WhatsApp', contactHint: 'Al menos correo, teléfono o WeChat',
    age: 'Edad', ivf_before: '¿Ha hecho FIV?', yes: 'Sí', no: 'No', frozen: 'Ya congelados', none: 'Nada', eggs: 'Óvulos', embryos: 'Embriones',
    start: '¿Cuándo quiere empezar?', asap: 'Lo antes posible', m3: 'En 3 meses', m6: 'En 6 meses', later: 'Solo me informo', note: 'Algo más', notePh: 'Resultados previos, dudas importantes…',
    method: 'Cómo reunirnos', methods: { zoom: 'Video por Zoom', wechat: 'Video por WeChat', phone: 'Teléfono' }, tz: 'Su zona horaria', topic: '¿De qué quiere hablar?',
    pickSlot: 'Elija un horario (en su zona horaria, unos 30 minutos)', loadingSlots: 'Cargando horarios libres…', noSlots: 'Las asesoras no tienen horarios libres en las próximas dos semanas; proponga horarios abajo.',
    chosen: 'Elegido', noneFit: '¿Ninguno le funciona?', propose: 'Proponer mis horarios', backToSlots: '← Volver a los horarios libres', slots: 'Horarios posibles (hasta 3)', anyTime: 'Cualquier hora: que la asesora proponga',
    aboutDonor: (c) => `Me interesa la donante ${c}`,
    consent: 'Acepto que MeQilin me contacte sobre esta consulta.', submit: 'Agendar', sending: 'Enviando…',
    doneTitle: '¡Listo, gracias!', doneRef: (ref) => `Referencia ${ref}`, doneSlot: 'Su horario', doneAsk: 'Una asesora confirmará el horario en un día hábil.', doneMail: 'Le enviamos un correo de confirmación con el enlace de abajo.',
    statusLink: 'Ver, cambiar horario o cancelar', keepLink: 'Guarde este enlace: es la única forma de ver esta reserva.', back: 'Volver al inicio', again: 'Agendar otra',
    stTitle: 'Mi reserva', stSteps: ['Recibida', 'La asesora confirma', 'Reunión agendada'], st: { new: 'Recibida: una asesora confirmará pronto', contacted: 'Su asesora ya le contactó', converted: 'Su asesora está preparando todo', scheduled: 'Su reunión está agendada', closed: 'Esta reserva está cerrada' },
    stCancelled: 'Usted canceló esta reserva. Puede agendar de nuevo cuando quiera.', stWhen: 'Horario', stAsk: 'Horarios propuestos', stAny: 'La asesora le propondrá un horario', stJoin: 'Entrar a la reunión', stPass: 'Contraseña', stMethod: 'Cómo', stServices: 'Tema',
    reschedule: 'Cambiar horario', cancel: 'Cancelar reserva', cancelSure: '¿Cancelar esta reserva?', cancelled: 'Cancelada', saved: 'Horario actualizado', locked: 'Su reunión ya está agendada; contacte a su asesora para cambiarla.', newBooking: 'Agendar de nuevo',
    stNotFound: 'No encontramos esta reserva. Puede que el enlace esté incompleto; ábralo desde su correo de confirmación.',
    costsCta: 'Conocer los costos de mi caso', faqLead: '¿No encuentra su pregunta? Pregúntele a una asesora.', aboutCta: 'Agende una reunión para conocernos',
    errors: { name: 'Escriba su nombre y apellido', email: 'El correo no parece válido', phone: 'Revise el teléfono e incluya el código de país', contact: 'Indique al menos correo, teléfono o WeChat', services: 'Elija al menos un servicio', meeting_method: 'Elija cómo reunirnos', meeting_time: 'Elija un horario libre, o proponga horarios / marque “Cualquier hora”', slot_taken: 'Ese horario se acaba de ocupar; elija otro', rate: 'Demasiados envíos; intente más tarde', consent: 'Marque la casilla de consentimiento', not_found: 'Reserva no encontrada', locked: 'Su reunión ya está agendada; contacte a su asesora' },
  },
};

const TZS = ['Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Taipei', 'Asia/Singapore', 'Asia/Tokyo', 'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York',
  'America/Mexico_City', 'America/Tijuana', 'America/Toronto', 'America/Vancouver', 'Europe/London', 'Europe/Paris', 'Australia/Sydney'];

const root = () => document.getElementById('root');
const browserLang = () => { const l = (navigator.language || 'zh').toLowerCase(); return l.startsWith('zh') ? 'zh' : l.startsWith('es') ? 'es' : 'en'; };
const getLang = () => { try { const l = localStorage.getItem(LANG_KEY); if (T[l]) return l; } catch { /* 无痕模式 */ } return browserLang(); };
const setLang = (l) => { try { localStorage.setItem(LANG_KEY, l); } catch { /* 无痕模式只这一次 */ } };
const nav = (p) => { if (go(p)) render(); };
const myTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'; } catch { return 'Asia/Shanghai'; } };
const regionName = (code, lang) => { try { return new Intl.DisplayNames([LOCALE[lang]], { type: 'region' }).of(code); } catch { return code; } };
const fmtAt = (iso, tz, lang, o = { dateStyle: 'full', timeStyle: 'short' }) => new Intl.DateTimeFormat(LOCALE[lang], { timeZone: tz, ...o }).format(new Date(iso));
const dayKey = (iso, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const codeFrom = (s) => decodeURIComponent(s).replaceAll('/', '-'); // 在线演示的 # 路由把横线变成了 /

const logo = '<svg class="site-logo" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18.5" fill="none" stroke="#c49e64" stroke-width="1.2"/><circle cx="20" cy="20" r="15" fill="none" stroke="#c49e64" stroke-width=".5" opacity=".6"/><text x="20" y="26.5" text-anchor="middle" font-size="17" fill="#c49e64" font-family="Songti SC, Noto Serif SC, serif">麒</text></svg>';

function frame(inner, t, lang, section) {
  const links = [['services', '/services'], ['profiles', '/profiles'], ['costs', '/costs'], ['faq', '/faq'], ['about', '/about']];
  return `<div class="site" lang="${LOCALE[lang]}">
    <header class="site-top"><a href="/" class="site-brand">${logo}<span><b>美麒麟</b><small>MEQILIN</small></span></a>
      <button class="site-burger" aria-label="${esc(t.menu)}" aria-expanded="false">☰</button>
      <nav class="site-nav">${links.map(([k, h]) => `<a href="${h}" class="${section === k ? 'on' : ''}">${esc(t.nav[k])}</a>`).join('')}
        <a href="/consult" class="cta">${esc(t.nav.consult)}</a></nav>
      <span class="grow"></span>
      <div class="site-lang">${SITE_LANGS.map(([k, l]) => `<button data-lang="${k}" class="${k === lang ? 'on' : ''}" lang="${k}">${esc(l)}</button>`).join('')}</div>
      <a href="/portal" class="site-signin">${esc(t.signin)}</a></header>
    <main id="site-main">${inner}</main>
    <footer class="site-foot"><div class="site-wrap">
      <div class="site-foot-cols">
        <div><b>${esc(t.footer)}</b><p class="small">${esc(t.footNote)}</p></div>
        <div><b>${esc(t.nav.services)}</b>${SERVICES.map((s) => `<a href="/services/${s.key}">${esc(s[lang].name)}</a>`).join('')}</div>
        <div><b>${esc(t.nav.about)}</b>${links.slice(1).map(([k, h]) => `<a href="${h}">${esc(t.nav[k])}</a>`).join('')}<a href="/consult">${esc(t.nav.consult)}</a></div>
        <div><b>${esc(t.signin)}</b><a href="/portal">${esc(t.signin)}</a><a href="${RECRUIT}" data-ext>${esc(t.donorLink)} ↗</a><a href="/ivf">${esc(t.staff)}</a></div>
      </div>
      <div class="site-foot-bottom">© ${new Date().getFullYear()} ${esc(t.footer)}</div></div></footer></div>`;
}

export async function render() {
  const lang = getLang();
  const t = T[lang];
  document.title = t.title;
  document.documentElement.lang = LOCALE[lang];
  const path = currentPath().replace(/\/+$/, '') || '/';
  const r = route(path);
  root().innerHTML = frame(`<div class="site-loading">…</div>`, t, lang, r.section);
  bindFrame(t);
  window.scrollTo?.(0, 0);
  const main = root().querySelector('#site-main');
  try {
    await r.page(main, t, lang);
  } catch (e) {
    main.innerHTML = `<section class="site-sec"><div class="site-wrap narrow"><div class="notice red">${esc(t.errors[e.message] || e.message)}</div></div></section>`;
  }
}

function route(path) {
  let m;
  if (path === '/') return { page: homePage };
  if (path === '/services') return { section: 'services', page: servicesPage };
  if ((m = path.match(/^\/services\/([a-z_]+)$/)) && SERVICE[m[1]]) return { section: 'services', page: (el, t, l) => servicePage(el, t, l, m[1]) };
  if (path === '/profiles') return { section: 'profiles', page: profilesPage };
  if ((m = path.match(/^\/profiles\/(.+)$/))) return { section: 'profiles', page: (el, t, l) => profilePage(el, t, l, codeFrom(m[1])) };
  if (path === '/costs') return { section: 'costs', page: costsPage };
  if (path === '/faq') return { section: 'faq', page: faqPage };
  if (path === '/about') return { section: 'about', page: aboutPage };
  if ((m = path.match(/^\/consult\/s\/([0-9a-f]{32})$/))) return { page: (el, t, l) => statusPage(el, t, l, m[1]) };
  if ((m = path.match(/^\/consult\/donor\/(.+)$/))) return { page: (el, t, l) => consultPage(el, t, l, 'donor_egg_surrogacy', codeFrom(m[1])) };
  if ((m = path.match(/^\/consult(?:\/([a-z_]+))?$/))) return { page: (el, t, l) => consultPage(el, t, l, m[1]) };
  return { page: homePage };
}

function bindFrame() {
  const r = root();
  r.querySelector('.site-lang').onclick = (e) => { const b = e.target.closest('[data-lang]'); if (b) { setLang(b.dataset.lang); render(); } };
  const burger = r.querySelector('.site-burger');
  burger.onclick = () => { const open = r.querySelector('.site-top').classList.toggle('open'); burger.setAttribute('aria-expanded', String(open)); };
  r.querySelectorAll('[data-jump]').forEach((a) => {
    a.onclick = (e) => { e.preventDefault(); e.stopPropagation(); document.getElementById(a.dataset.jump)?.scrollIntoView({ behavior: 'smooth' }); };
  });
}

// ───────── 小部件 ─────────

const band = (text, href, label) => `<div class="site-band"><span>${esc(text)}</span><a href="${href}" class="btn gold">${esc(label)}</a></div>`;
const accordion = (items) => `<div class="acc">${items.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>`;
const svcCard = (s, t, lang) => { const x = s[lang]; return `<article class="svc"><div class="svc-ico">${s.icon}</div><h3>${esc(x.name)}</h3><div class="svc-short">${esc(x.short)}</div>
  <p>${esc(x.body)}</p><ul>${x.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
  <div class="row wrap svc-actions"><a href="/services/${s.key}" class="btn">${esc(t.more)}</a><a href="/consult/${s.key}" class="btn ghost">${esc(t.ask)} →</a></div></article>`; };

function donorFacts(d, t, lang, keys = ['age', 'height_cm', 'blood', 'ethnicity', 'education']) {
  const p = d.profile;
  const val = (k) => (k === 'age' ? t.yrs(p.age) : k === 'height_cm' ? t.cm(p.height_cm) : tv(p[k], lang));
  return keys.filter((k) => p[k] !== undefined).map((k) => `<div><span>${esc(t.pf[k])}</span><b>${esc(val(k))}</b></div>`).join('');
}
const donorCard = (d, t, lang) => `<a class="dcard" href="/profiles/${esc(d.code)}"><div class="dcard-top"><span class="dcard-code">${esc(d.code)}</span>${d.proven ? `<span class="badge-gold">★ ${esc(t.proven)}</span>` : ''}</div>
  <div class="dfacts">${donorFacts(d, t, lang)}</div>${d.profile.bio ? `<p class="dbio">${esc(d.profile.bio.slice(0, 120))}${d.profile.bio.length > 120 ? '…' : ''}</p>` : ''}
  <span class="dcard-more">${esc(t.view)} →</span></a>`;

// ───────── 首页 ─────────

async function homePage(el, t, lang) {
  el.innerHTML = `<section class="site-hero"><div class="site-wrap">
      <div class="eyebrow">${esc(t.heroEyebrow)}</div><h1>${esc(t.heroTitle)}</h1><p>${esc(t.heroBody)}</p>
      <div class="row wrap" style="gap:12px"><a href="/consult" class="btn gold lg">${esc(t.heroCta)}</a><a href="/services" class="btn ghost lg on-dark">${esc(t.heroCta2)}</a></div>
      <div class="hero-note">${esc(t.heroNote)}</div></div></section>
    <section class="site-sec" id="services"><div class="site-wrap">
      <h2>${esc(t.servicesTitle)}</h2><p class="lead">${esc(t.servicesBody)}</p>
      <div class="svc-grid">${SERVICES.map((s) => svcCard(s, t, lang)).join('')}</div></div></section>
    <section class="site-sec alt" id="how"><div class="site-wrap"><h2>${esc(t.howTitle)}</h2>
      <ol class="how">${t.how.map(([h, b], i) => `<li><span class="n">${i + 1}</span><b>${esc(h)}</b><span>${esc(b)}</span></li>`).join('')}</ol></div></section>
    <section class="site-sec"><div class="site-wrap"><h2>${esc(t.whyTitle)}</h2>
      <div class="why">${t.why.map(([h, b]) => `<div><b>${esc(h)}</b><p>${esc(b)}</p></div>`).join('')}</div>
      <h2 class="mt">${esc(t.portalTitle)}</h2>
      <div class="portal-feat">${t.portal.map(([h, b], i) => `<div><span class="pf-ico">${['◔', '▦', '▤', '✆'][i]}</span><b>${esc(h)}</b><p>${esc(b)}</p></div>`).join('')}</div></div></section>
    <section class="site-sec alt" id="lib"><div class="site-wrap"><div class="row wrap sec-head"><h2>${esc(t.libTitle)}</h2><span class="grow"></span><a href="/profiles" class="btn ghost">${esc(t.libAll)} →</a></div>
      <p class="lead">${esc(t.libBody)}</p><div class="dgrid" id="lib-preview"></div></div></section>
    <section class="site-sec"><div class="site-wrap narrow"><div class="row wrap sec-head"><h2>${esc(t.faqTitle)}</h2><span class="grow"></span><a href="/faq" class="btn ghost">${esc(t.faqAll)} →</a></div>
      ${accordion(FAQ[lang].flatMap(([, qs]) => qs.slice(0, 1)).slice(0, 5))}
      ${band(t.formBody, '/consult', t.heroCta)}
      <div class="site-donor"><span>${esc(t.donorBand)}</span> <a href="${RECRUIT}" data-ext>${esc(t.donorLink)} ↗</a></div></div></section>`;
  const list = await api.get('/public/profiles').catch(() => []);
  const box = el.querySelector('#lib-preview');
  if (box) box.innerHTML = list.length ? list.slice(0, 3).map((d) => donorCard(d, t, lang)).join('') : `<div class="muted">${esc(t.noProfiles)}</div>`;
}

// ───────── 服务 ─────────

async function servicesPage(el, t, lang) {
  el.innerHTML = `<section class="site-sec page-head"><div class="site-wrap"><h1 class="site-h1">${esc(t.servicesPage)}</h1><p class="lead">${esc(t.servicesLead)}</p>
      <div class="svc-grid">${SERVICES.map((s) => svcCard(s, t, lang)).join('')}</div></div></section>
    <section class="site-sec alt"><div class="site-wrap"><h2>${esc(t.compare.title)}</h2>
      <div class="tbl-wrap"><table class="cmp"><thead><tr>${t.compare.cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
      <tbody>${SERVICES.map((s) => `<tr><td><a href="/services/${s.key}">${esc(s[lang].name)}</a></td>${t.compare.rows[s.key].map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="muted small">${esc(t.compare.note)}</p>
      <h2 class="mt">${esc(t.howTitle)}</h2><ol class="how">${t.how.map(([h, b], i) => `<li><span class="n">${i + 1}</span><b>${esc(h)}</b><span>${esc(b)}</span></li>`).join('')}</ol>
      ${band(t.formBody, '/consult', t.heroCta)}</div></section>`;
}

async function servicePage(el, t, lang, key) {
  const s = SERVICE[key]; const x = s[lang]; const d = DETAIL[key][lang];
  const list = (items) => `<ul class="ticks">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
  el.innerHTML = `<section class="svc-hero"><div class="site-wrap"><a href="/services" class="crumb">← ${esc(t.servicesPage)}</a>
      <div class="svc-hero-ico">${s.icon}</div><h1>${esc(x.name)}</h1><p>${esc(d.lead)}</p>
      <div class="row wrap" style="gap:12px"><a href="/consult/${key}" class="btn gold lg">${esc(t.bookThis)}</a></div></div></section>
    <section class="site-sec"><div class="site-wrap svc-layout"><div>
      <h2>${esc(t.who)}</h2>${list(d.who)}
      <h2 class="mt">${esc(t.steps)}</h2>
      <div class="total"><span>${esc(t.total)}</span>${esc(d.total)}</div>
      <ol class="timeline">${d.steps.map(([h, dur, b], i) => `<li><span class="tl-n">${i + 1}</span><div><div class="tl-h"><b>${esc(h)}</b><span class="tl-dur">${esc(dur)}</span></div><p>${esc(b)}</p></div></li>`).join('')}</ol>
      <div class="two"><div><h2>${esc(t.included)}</h2>${list(d.included)}</div><div><h2>${esc(t.prepare)}</h2>${list(d.prepare)}</div></div>
      <h2 class="mt">${esc(t.costParts)}</h2><div class="chips static">${d.costs.map((c) => `<span class="chip"><span>${esc(c)}</span></span>`).join('')}</div>
      <p><a href="/costs">${esc(t.costLink)} →</a></p>
      <h2 class="mt">${esc(t.sfaq)}</h2>${accordion(d.faq)}
    </div><aside class="svc-side"><div class="side-card"><b>${esc(x.name)}</b><p class="small">${esc(x.short)}</p>
        <a href="/consult/${key}" class="btn gold block">${esc(t.bookThis)}</a><div class="small muted">${esc(t.heroNote)}</div></div>
      <div class="side-card"><b>${esc(t.other)}</b>${SERVICES.filter((o) => o.key !== key).map((o) => `<a href="/services/${o.key}" class="side-link">${o.icon} ${esc(o[lang].name)}</a>`).join('')}</div></aside></div></section>`;
}

// ───────── 捐卵者库 ─────────

const EDU_RANK = (e) => { const s = String(e || ''); return /博士|Doctor/.test(s) ? 4 : /硕士|Master/.test(s) ? 3 : /本科|Bachelor/.test(s) && !/在读/.test(s) ? 2 : 1; };

async function profilesPage(el, t, lang) {
  const all = await api.get('/public/profiles');
  const bloods = [...new Set(all.map((d) => d.profile.blood).filter(Boolean))].sort();
  const eduOpts = lang === 'zh' ? [['2', '本科及以上'], ['3', '硕士及以上']] : lang === 'es' ? [['2', 'Licenciatura o más'], ['3', 'Maestría o más']] : [['2', 'Bachelor’s or higher'], ['3', 'Master’s or higher']];
  el.innerHTML = `<section class="site-sec page-head"><div class="site-wrap"><h1 class="site-h1">${esc(t.libTitle)}</h1><p class="lead">${esc(t.profilesLead)}</p>
    <form class="dfilter" id="df">
      <label>${esc(t.filters.blood)}<select class="input" name="blood"><option value="">${esc(t.filters.all)}</option>${bloods.map((b) => `<option>${esc(b)}</option>`).join('')}</select></label>
      <label>${esc(t.filters.edu)}<select class="input" name="edu"><option value="">${esc(t.filters.all)}</option>${eduOpts.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></label>
      <label>${esc(t.filters.age)}<select class="input" name="age"><option value="">${esc(t.filters.all)}</option><option value="0-25">≤ 25</option><option value="26-29">26–29</option><option value="30-99">30+</option></select></label>
      <label class="row" style="gap:6px"><input type="checkbox" name="proven"> ${esc(t.filters.proven)}</label>
      <button type="reset" class="btn ghost">${esc(t.filters.reset)}</button>
    </form>
    <div class="dgrid" id="dg"></div>
    <p class="muted small mt">${esc(t.profileNote)}</p>
    ${band(t.formBody, '/consult/donor_egg_surrogacy', t.heroCta)}</div></section>`;
  const f = el.querySelector('#df');
  const draw = () => {
    const [a0, a1] = (f.age.value || '0-999').split('-').map(Number);
    const rows = all.filter((d) => (!f.blood.value || d.profile.blood === f.blood.value) && (!f.edu.value || EDU_RANK(d.profile.education) >= Number(f.edu.value))
      && (!f.proven.checked || d.proven) && (!f.age.value || (d.profile.age >= a0 && d.profile.age <= a1)));
    el.querySelector('#dg').innerHTML = rows.length ? rows.map((d) => donorCard(d, t, lang)).join('') : `<div class="empty">${esc(t.noProfiles)}</div>`;
  };
  f.onchange = draw; f.onreset = () => setTimeout(draw);
  draw();
}

async function profilePage(el, t, lang, code) {
  let d;
  try { d = await api.get(`/public/profiles/${encodeURIComponent(code)}`); } catch {
    el.innerHTML = `<section class="site-sec"><div class="site-wrap narrow"><a href="/profiles" class="crumb">${esc(t.backLib)}</a><div class="empty">${esc(t.notFound)}</div></div></section>`; return;
  }
  el.innerHTML = `<section class="site-sec page-head"><div class="site-wrap svc-layout"><div>
      <a href="/profiles" class="crumb">${esc(t.backLib)}</a>
      <div class="row wrap" style="gap:12px;align-items:center"><h1 class="site-h1" style="margin:0">${esc(d.code)}</h1>${d.proven ? `<span class="badge-gold">★ ${esc(t.proven)}</span>` : ''}</div>
      <div class="dfacts big">${donorFacts(d, t, lang, ['age', 'height_cm', 'blood', 'ethnicity', 'eyes', 'hair', 'education'])}${d.region ? `<div><span>${esc(t.pf.region)}</span><b>${esc(d.region)}</b></div>` : ''}</div>
      ${d.profile.bio ? `<h2 class="mt">${esc(t.pf.bio)}</h2><blockquote class="dquote">${esc(d.profile.bio)}</blockquote>` : ''}
      <p class="muted small mt">${esc(t.profileNote)}</p></div>
    <aside class="svc-side"><div class="side-card"><b>${esc(t.askDonor)}</b><p class="small">${esc(t.libBody)}</p>
      <a href="/consult/donor/${esc(d.code)}" class="btn gold block">${esc(t.askDonor)}</a></div>
      <div class="side-card"><a href="/services/donor_egg_surrogacy" class="side-link">✿ ${esc(SERVICE.donor_egg_surrogacy[lang].name)} →</a></div></aside></div></section>`;
}

// ───────── 费用、常见问题、关于 ─────────

async function costsPage(el, t, lang) {
  const c = COSTS[lang];
  el.innerHTML = `<section class="site-sec page-head"><div class="site-wrap narrow"><h1 class="site-h1">${esc(c.title)}</h1><p class="lead">${esc(c.lead)}</p>
    <h2>${esc(c.partsTitle)}</h2><div class="cost-grid">${c.parts.map(([h, b]) => `<div><b>${esc(h)}</b><p>${esc(b)}</p></div>`).join('')}</div>
    <h2 class="mt">${esc(c.payTitle)}</h2><ol class="pay">${c.pay.map(([h, b]) => `<li><b>${esc(h)}</b><span>${esc(b)}</span></li>`).join('')}</ol>
    ${band(c.note, '/consult', t.costsCta)}</div></section>`;
}

async function faqPage(el, t, lang) {
  el.innerHTML = `<section class="site-sec page-head"><div class="site-wrap narrow"><h1 class="site-h1">${esc(t.faqTitle)}</h1><p class="lead">${esc(t.faqLead)}</p>
    <div class="chips faq-cats">${FAQ[lang].map(([cat], i) => `<a href="/faq" class="chip" data-jump="faq-${i}"><span>${esc(cat)}</span></a>`).join('')}</div>
    ${FAQ[lang].map(([cat, qs], i) => `<h2 class="mt" id="faq-${i}">${esc(cat)}</h2>${accordion(qs)}`).join('')}
    ${band(t.formBody, '/consult', t.heroCta)}</div></section>`;
  bindFrame(t);
}

async function aboutPage(el, t, lang) {
  const a = ABOUT[lang];
  const info = await api.get('/public/site').catch(() => ({ clinics: [] }));
  el.innerHTML = `<section class="site-sec page-head"><div class="site-wrap narrow"><h1 class="site-h1">${esc(a.title)}</h1><p class="lead">${esc(a.lead)}</p>
    <h2>${esc(a.howTitle)}</h2><div class="why">${a.how.map(([h, b]) => `<div><b>${esc(h)}</b><p>${esc(b)}</p></div>`).join('')}</div>
    ${info.clinics?.length ? `<h2 class="mt">${esc(a.clinicsTitle)}</h2><div class="chips static">${info.clinics.map((c) => `<span class="chip"><span>📍 ${esc(c.city)} · ${esc(regionName(c.country === 'other' ? 'US' : c.country, lang))}</span></span>`).join('')}</div><p class="muted small">${esc(a.clinicsNote)}</p>` : ''}
    <h2 class="mt">${esc(a.promiseTitle)}</h2><ul class="ticks">${a.promise.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
    ${band(t.formBody, '/consult', t.aboutCta)}</div></section>`;
}

// ───────── 选时段（约会议、改时间共用） ─────────

/** 把空闲时段画成"日期一排 + 时间格子"，按访客时区显示。返回 { get(): iso|null, setTz(tz) } */
function slotPicker(box, slots, t, lang, tz0, selected = null) {
  let tz = tz0; let pick = selected; let day = null;
  const draw = () => {
    if (!slots.length) { box.innerHTML = `<div class="notice">${esc(t.noSlots)}</div>`; return; }
    const days = [...new Set(slots.map((s) => dayKey(s, tz)))];
    if (!day || !days.includes(day)) day = pick && days.includes(dayKey(pick, tz)) ? dayKey(pick, tz) : days[0];
    const first = (k) => slots.find((s) => dayKey(s, tz) === k);
    box.innerHTML = `<div class="slot-days">${days.map((k) => { const s = first(k); return `<button type="button" data-day="${k}" class="${k === day ? 'on' : ''}">
        <small>${esc(fmtAt(s, tz, lang, { weekday: 'short' }))}</small><b>${esc(fmtAt(s, tz, lang, { month: 'numeric', day: 'numeric' }))}</b></button>`; }).join('')}</div>
      <div class="slot-times">${slots.filter((s) => dayKey(s, tz) === day).map((s) => `<button type="button" data-slot="${s}" class="${s === pick ? 'on' : ''}">${esc(fmtAt(s, tz, lang, { hour: 'numeric', minute: '2-digit' }))}</button>`).join('')}</div>
      <div class="slot-chosen">${pick ? `${esc(t.chosen)}：<b>${esc(fmtAt(pick, tz, lang))}</b>` : ''}</div>`;
  };
  box.onclick = (e) => {
    const d = e.target.closest('[data-day]'); const s = e.target.closest('[data-slot]');
    if (d) { day = d.dataset.day; draw(); }
    if (s) { pick = s.dataset.slot; draw(); box.dispatchEvent(new Event('picked', { bubbles: true })); }
  };
  draw();
  return { get: () => pick, setTz: (z) => { tz = z; draw(); }, clear: () => { pick = null; draw(); } };
}

// ───────── 约会议 ─────────

const radios = (name, opts, sel = '') => `<div class="chips">${opts.map(([v, l]) => `<label class="chip"><input type="radio" name="${name}" value="${v}" ${v === sel ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;

async function consultPage(el, t, lang, pre, donor = null) {
  const tz = myTz();
  const tzs = TZS.includes(tz) ? TZS : [tz, ...TZS];
  const countries = COUNTRY_LIST.map((c) => [c.code, regionName(c.code, lang)]).sort((a, b) => a[1].localeCompare(b[1], lang));
  const defaultCountry = tz.startsWith('Asia/Shanghai') ? 'CN' : tz.startsWith('America/') ? (tz.includes('Mexico') || tz.includes('Tijuana') ? 'MX' : 'US') : '';
  const langs = ['zh', 'yue', 'en', 'es'].filter((k) => LANGUAGES[k]);
  const langLabel = { zh: { zh: '普通话', en: 'Mandarin', es: 'Mandarín' }, yue: { zh: '粤语', en: 'Cantonese', es: 'Cantonés' }, en: { zh: '英语', en: 'English', es: 'Inglés' }, es: { zh: '西班牙语', en: 'Spanish', es: 'Español' } };
  const zh = `<label class="field"><span>${esc(t.name_zh)}</span><input class="input" name="name_zh"></label>`;
  const en = `<label class="field"><span>${esc(t.en_first)}</span><input class="input" name="en_first" autocomplete="given-name"></label>
    <label class="field"><span>${esc(t.en_last)}</span><input class="input" name="en_last" autocomplete="family-name"></label>`;
  el.innerHTML = `<section class="site-sec page-head"><div class="site-wrap narrow">
    <h1 class="site-h1">${esc(t.formTitle)}</h1><p class="lead">${esc(t.formBody)}</p>
    ${donor ? `<div class="notice gold-note">✿ ${esc(t.aboutDonor(donor))} · <a href="/profiles/${esc(donor)}">${esc(t.view)}</a></div>` : ''}
    <form id="cf" class="site-form" novalidate>
      <input type="text" name="website" tabindex="-1" autocomplete="off" class="hp" aria-hidden="true">
      <fieldset><legend>1 · ${esc(t.s1)}</legend><div class="svc-pick">${SERVICES.map((s) => `<label class="pick"><input type="checkbox" name="services" value="${s.key}" ${s.key === pre ? 'checked' : ''}>
        <span><b>${esc(s[lang].name)}</b><small>${esc(s[lang].short)}</small></span></label>`).join('')}</div></fieldset>
      <fieldset><legend>2 · ${esc(t.s4)}</legend>
        <div class="g2"><div class="field"><span>${esc(t.method)}</span>${radios('method', MEETING_METHODS.map((k) => [k, t.methods[k]]), lang === 'zh' ? 'wechat' : 'zoom')}</div>
          <label class="field"><span>${esc(t.tz)}</span><select class="input" name="tz">${tzs.map((z) => `<option value="${z}" ${z === tz ? 'selected' : ''}>${esc(z.replace(/_/g, ' '))}</option>`).join('')}</select></label></div>
        <div id="pick-wrap"><div class="field"><span>${esc(t.pickSlot)}</span><div id="slots" class="slots"><div class="muted">${esc(t.loadingSlots)}</div></div></div>
          <div class="small">${esc(t.noneFit)} <a href="#" id="to-propose">${esc(t.propose)}</a></div></div>
        <div id="propose" hidden><div class="small"><a href="#" id="to-slots">${esc(t.backToSlots)}</a></div>
          <div class="field"><span>${esc(t.slots)}</span><div class="g3">${[0, 1, 2].map((i) => `<input class="input" type="datetime-local" name="slot${i}" step="900">`).join('')}</div></div>
          <label class="row small" style="gap:8px"><input type="checkbox" name="any_time"> ${esc(t.anyTime)}</label></div>
        <label class="field"><span>${esc(t.topic)}</span><input class="input" name="topic" maxlength="200" value="${donor ? esc(t.aboutDonor(donor)) : ''}"></label></fieldset>
      <fieldset><legend>3 · ${esc(t.s2)}</legend>
        <div class="g3">${lang === 'zh' ? zh + en : en + zh}</div>
        <div class="g3"><div class="field"><span>${esc(t.sex)}</span>${radios('sex', [['F', t.female], ['M', t.male]])}</div>
          <label class="field"><span>${esc(t.country)}</span><select class="input" name="country"><option value="">—</option>${countries.map(([c, n]) => `<option value="${c}" ${c === defaultCountry ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
          <div class="field"><span>${esc(t.languages)}</span><div class="chips">${langs.map((k) => `<label class="chip"><input type="checkbox" name="languages" value="${k}" ${k === lang ? 'checked' : ''}><span>${esc(langLabel[k][lang])}</span></label>`).join('')}</div></div></div>
        <div class="muted small">${esc(t.contactHint)}</div>
        <div class="g2"><label class="field"><span>${esc(t.email)}</span><input class="input" name="email" type="email" autocomplete="email"></label>
          <label class="field"><span>${esc(t.phone)}</span><input class="input" name="phone" type="tel" autocomplete="tel" placeholder="${lang === 'zh' ? '+86 138 0000 0000' : '+1 619 555 0100'}"></label></div>
        <div class="g2"><label class="field"><span>${esc(t.wechat)}</span><input class="input" name="wechat"></label>
          <label class="field"><span>${esc(t.whatsapp)}</span><input class="input" name="whatsapp" type="tel"></label></div></fieldset>
      <fieldset><legend>4 · ${esc(t.s3)}</legend>
        <div class="g2"><label class="field"><span>${esc(t.age)}</span><input class="input" name="age" type="number" min="18" max="70" inputmode="numeric"></label>
          <div class="field"><span>${esc(t.ivf_before)}</span>${radios('ivf_before', [['yes', t.yes], ['no', t.no]])}</div></div>
        <div class="g2"><div class="field"><span>${esc(t.frozen)}</span>${radios('frozen', [['none', t.none], ['eggs', t.eggs], ['embryos', t.embryos]])}</div>
          <div class="field"><span>${esc(t.start)}</span>${radios('start', [['asap', t.asap], ['3m', t.m3], ['6m', t.m6], ['later', t.later]])}</div></div>
        <label class="field"><span>${esc(t.note)}</span><textarea class="input" name="note" rows="3" maxlength="2000" placeholder="${esc(t.notePh)}"></textarea></label></fieldset>
      <label class="row small consent" style="gap:8px"><input type="checkbox" name="consent"> ${esc(t.consent)}</label>
      <div class="notice red" id="cf-err" hidden></div>
      <button class="btn gold lg" id="cf-go">${esc(t.submit)}</button>
    </form></div></section>`;

  const f = el.querySelector('#cf');
  const now = new Date(Date.now() + 3600_000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  f.querySelectorAll('[type=datetime-local]').forEach((x) => { x.min = now; });
  let picker = null; let proposing = false;
  const loadSlots = async () => {
    const r = await api.get('/public/slots').catch(() => ({ slots: [] }));
    picker = slotPicker(el.querySelector('#slots'), r.slots, t, lang, f.tz.value, picker?.get());
    if (!r.slots.length) setPropose(true);
  };
  const setPropose = (on) => { proposing = on; el.querySelector('#propose').hidden = !on; el.querySelector('#pick-wrap').hidden = on; };
  el.querySelector('#to-propose').onclick = (e) => { e.preventDefault(); setPropose(true); };
  el.querySelector('#to-slots').onclick = (e) => { e.preventDefault(); setPropose(false); };
  f.tz.onchange = () => picker?.setTz(f.tz.value);
  await loadSlots();

  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = el.querySelector('#cf-err');
    const show = (code) => { err.textContent = t.errors[code] || code; err.hidden = false; err.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
    err.hidden = true;
    const all = (n) => [...f.querySelectorAll(`[name=${n}]:checked`)].map((x) => x.value);
    const one = (n) => f.querySelector(`[name=${n}]:checked`)?.value || undefined;
    if (!f.consent.checked) return show('consent');
    const tz2 = f.tz.value;
    const body = {
      website: f.website.value, lang, services: all('services'), name_zh: f.name_zh.value, en_first: f.en_first.value, en_last: f.en_last.value, sex: one('sex'),
      country: f.country.value, languages: all('languages'), email: f.email.value, phone: f.phone.value, wechat: f.wechat.value, whatsapp: f.whatsapp.value,
      about: { age: f.age.value ? Number(f.age.value) : undefined, ivf_before: one('ivf_before'), frozen: one('frozen'), start: one('start'), note: f.note.value, donor: donor || undefined },
      meeting: { method: one('method'), timezone: tz2, topic: f.topic.value,
        slot_at: !proposing ? picker?.get() || undefined : undefined,
        any_time: proposing && f.any_time.checked,
        slots: proposing ? [0, 1, 2].map((i) => f[`slot${i}`].value).filter(Boolean).map((v) => zonedToIso(v, tz2)) : [] },
    };
    const btn = el.querySelector('#cf-go');
    btn.disabled = true; btn.textContent = t.sending;
    try {
      const r = await api.post('/public/inquiries', body);
      const link = `/consult/s/${r.token}`;
      el.innerHTML = `<section class="site-sec"><div class="site-wrap narrow"><div class="site-done"><div class="tick">✓</div><h1 class="site-h1">${esc(t.doneTitle)}</h1>
        <p class="lead">${esc(t.doneRef(r.ref))}</p>
        ${r.slot_at ? `<div class="done-slot"><span>${esc(t.doneSlot)}</span><b>${esc(fmtAt(r.slot_at, tz2, lang))}</b><small>${esc(tz2.replace(/_/g, ' '))} · ${esc(t.methods[body.meeting.method])}</small></div>` : `<p>${esc(t.doneAsk)}</p>`}
        ${r.token ? `<p class="small">${esc(body.email ? t.doneMail : t.keepLink)}</p><a href="${link}" class="btn gold">${esc(t.statusLink)} →</a>` : ''}
        <div class="row wrap" style="gap:10px;justify-content:center;margin-top:18px"><a href="/" class="btn">${esc(t.back)}</a><a href="/consult" class="btn ghost" id="again">${esc(t.again)}</a></div></div></div></section>`;
      el.querySelector('#again').onclick = (ev) => { ev.preventDefault(); render(); };
      window.scrollTo?.(0, 0);
    } catch (ex) {
      btn.disabled = false; btn.textContent = t.submit;
      if (ex.message === 'slot_taken') { picker?.clear(); await loadSlots(); }
      if (t.errors[ex.message]) show(ex.message); else toast(ex.message, true);
    }
  };
}

// ───────── 状态页 ─────────

async function statusPage(el, t, lang, token) {
  let s;
  try { s = await api.get(`/public/inquiries/s/${token}`); } catch {
    el.innerHTML = `<section class="site-sec"><div class="site-wrap narrow"><h1 class="site-h1">${esc(t.stTitle)}</h1><div class="notice red">${esc(t.stNotFound)}</div><a href="/consult" class="btn gold">${esc(t.newBooking)}</a></div></section>`; return;
  }
  const tz = s.meeting?.timezone || myTz();
  const step = s.cancelled || s.status === 'closed' ? -1 : s.scheduled ? 2 : ['contacted', 'converted'].includes(s.status) ? 1 : 0;
  const draw = () => {
    el.innerHTML = `<section class="site-sec page-head"><div class="site-wrap narrow">
      <div class="crumb">${esc(t.doneRef(s.ref))}</div><h1 class="site-h1">${esc(t.stTitle)}</h1>
      ${step >= 0 ? `<ol class="st-steps">${t.stSteps.map((x, i) => `<li class="${i <= step ? 'on' : ''}"><span>${i < step ? '✓' : i + 1}</span>${esc(x)}</li>`).join('')}</ol>` : ''}
      <div class="st-card">
        <div class="st-status">${esc(s.cancelled ? t.stCancelled : t.st[s.status] || s.status)}</div>
        <dl class="st-dl">
          <dt>${esc(t.stServices)}</dt><dd>${s.services.map((k) => esc(SERVICE[k]?.[lang].name || k)).join(' / ')}</dd>
          <dt>${esc(t.stMethod)}</dt><dd>${esc(t.methods[s.meeting?.method] || '')}</dd>
          ${s.scheduled ? `<dt>${esc(t.stWhen)}</dt><dd><b>${esc(fmtAt(s.scheduled.starts_at, tz, lang))}</b> <small class="muted">${esc(tz.replace(/_/g, ' '))}</small></dd>`
            : s.slot_at ? `<dt>${esc(t.stWhen)}</dt><dd><b>${esc(fmtAt(s.slot_at, tz, lang))}</b> <small class="muted">${esc(tz.replace(/_/g, ' '))}</small></dd>`
              : s.meeting?.slots?.length ? `<dt>${esc(t.stAsk)}</dt><dd>${s.meeting.slots.map((x) => esc(fmtAt(x, tz, lang))).join('<br>')}</dd>` : `<dt>${esc(t.stWhen)}</dt><dd>${esc(t.stAny)}</dd>`}
        </dl>
        ${s.scheduled?.join_url ? `<a class="btn gold" href="${esc(s.scheduled.join_url)}" target="_blank" rel="noopener" data-ext>${esc(t.stJoin)} ↗</a>${s.scheduled.passcode ? ` <span class="small">${esc(t.stPass)}：<b>${esc(s.scheduled.passcode)}</b></span>` : ''}` : ''}
        ${s.can_change ? `<div class="row wrap st-actions"><button class="btn" id="st-move">${esc(t.reschedule)}</button><button class="btn ghost danger" id="st-cancel">${esc(t.cancel)}</button></div><div id="st-pick" hidden></div>`
          : s.scheduled ? `<p class="muted small">${esc(t.locked)}</p>` : ''}
      </div>
      ${s.cancelled || s.status === 'closed' ? `<a href="/consult" class="btn gold">${esc(t.newBooking)}</a>` : ''}
      <p class="muted small mt">${esc(t.keepLink)}</p></div></section>`;
    const mv = el.querySelector('#st-move');
    if (mv) {
      mv.onclick = async () => {
        const box = el.querySelector('#st-pick'); box.hidden = false;
        box.innerHTML = `<div class="muted">${esc(t.loadingSlots)}</div>`;
        const r = await api.get('/public/slots').catch(() => ({ slots: [] }));
        box.innerHTML = '<div class="slots" id="st-slots"></div>';
        const p = slotPicker(box.querySelector('#st-slots'), r.slots, t, lang, tz, null);
        box.addEventListener('picked', async () => {
          try { s = await api.post(`/public/inquiries/s/${token}/reschedule`, { slot_at: p.get() }); toast(t.saved); draw(); } catch (e) { toast(t.errors[e.message] || e.message, true); if (e.message === 'slot_taken') mv.onclick(); }
        }, { once: true });
      };
      el.querySelector('#st-cancel').onclick = async () => {
        if (!window.confirm(t.cancelSure)) return;
        try { s = await api.post(`/public/inquiries/s/${token}/cancel`); toast(t.cancelled); render(); } catch (e) { toast(t.errors[e.message] || e.message, true); }
      };
    }
  };
  draw();
}

export { T as SITE_TEXT, nav as siteNav };
