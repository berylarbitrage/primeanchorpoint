// 给客户看的网站（ivf.meiqilin.com），中文 / English / Español 可切换，不用登录：
//   /                 首页：服务、流程、捐卵者库预览、常见问题预览
//   /services[/key]   服务总览、每项服务详情（适合谁、流程和通常时间、包含什么、要准备什么、费用组成、常见问题）
//   /plan             方案自测：几个问题 → 建议的服务和原因，带着回答去约会议
//   /profiles         捐卵者库介绍：库本身只对签约客户开放（登录客户门户看），这里只说有几位、能看到什么、怎么开通
//   /costs /faq /about
//   /consult[/key]  填信息、选顾问的空闲时段（或提自己方便的时间）约会议
//   /consult/s/<token> 私人状态页：看进度、会议链接，改时间或取消（链接只在提交后和确认邮件里给访客）
// 已签约客户点"客户登录"进 /portal；想当捐献者的去 donor.meiqilin.com。
import { api } from '../api.js';
import { esc, toast, zonedToIso } from '../ui.js';
import { currentPath, go } from '../router.js';
import { COUNTRY_LIST, LANGUAGES } from '../intl.js';
import { SERVICES, SERVICE, SITE_LANGS, MEETING_METHODS } from '../services.js';
import { DETAIL, FAQ, COSTS, ABOUT } from '../site-content.js';
import { slotPicker as picker0, tzLabel } from '../slot-picker.js';

const RECRUIT = 'https://donor.meiqilin.com';
const LANG_KEY = 'mq_site_lang';
const LOCALE = { zh: 'zh-CN', en: 'en-US', es: 'es-MX' };

const T = {
  zh: {
    title: '美麒麟 · 冻卵、试管与代孕', signin: '客户登录', menu: '菜单',
    nav: { services: '服务', profiles: '捐献者库', costs: '费用与付款', faq: '常见问题', about: '关于我们', consult: '约会议' },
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
    method: '会议方式', methods: { zoom: 'Zoom 视频', wechat: '微信视频', phone: '电话' }, tz: '您的时区', topic: '想先聊什么（选填）', topicPh: '比如：捐卵加代孕的流程、大概要多长时间',
    pickSlot: '选一个顾问有空的时间', slotNote: '已换算成您的时区，每次约 30 分钟。', loadingSlots: '正在加载顾问的空闲时间…', noSlots: '最近两周顾问的时间都约满了，请提几个您方便的时间，我们来安排。',
    chosen: '已选', noneFit: '这些时间都不方便？', propose: '告诉我们您方便的时间', backToSlots: '← 回到顾问的空闲时间', slots: '方便的时间（最多 3 个）', anyTime: '什么时候都行，顾问来约',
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
    nav: { services: 'Services', profiles: 'Donors', costs: 'Costs', faq: 'FAQ', about: 'About', consult: 'Book a meeting' },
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
    method: 'How to meet', methods: { zoom: 'Zoom video', wechat: 'WeChat video', phone: 'Phone' }, tz: 'Your time zone', topic: 'What would you like to cover first? (optional)', topicPh: 'e.g. how donor-egg surrogacy works and how long it takes',
    pickSlot: 'Choose an open advisor time', slotNote: 'Shown in your time zone · about 30 minutes.', loadingSlots: 'Loading open advisor times…', noSlots: 'Our advisors are fully booked for the next two weeks — please suggest times below.',
    chosen: 'Selected', noneFit: 'None of these work for you?', propose: 'Tell us when you’re free', backToSlots: '← Back to open times', slots: 'Times that work (up to 3)', anyTime: 'Any time — have an advisor suggest one',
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
    method: 'Cómo reunirnos', methods: { zoom: 'Video por Zoom', wechat: 'Video por WeChat', phone: 'Teléfono' }, tz: 'Su zona horaria', topic: '¿De qué le gustaría hablar primero? (opcional)', topicPh: 'p. ej., cómo funciona la subrogación con óvulos donados y cuánto tarda',
    pickSlot: 'Elija un horario libre de una asesora', slotNote: 'Mostrado en su zona horaria · unos 30 minutos.', loadingSlots: 'Cargando horarios libres…', noSlots: 'Las asesoras no tienen horarios libres en las próximas dos semanas; proponga horarios abajo.',
    chosen: 'Elegido', noneFit: '¿Ninguno le conviene?', propose: 'Díganos cuándo puede', backToSlots: '← Volver a los horarios libres', slots: 'Horarios posibles (hasta 3)', anyTime: 'Cualquier hora: que la asesora proponga',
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


// 第二批文案：方案自测、捐卵者库（要登录）、信任条、手机底部按钮
const X = {
  zh: {
    navPlan: '方案自测', mcta: '约免费咨询',
    trust: [['⚖', '双方各自的独立律师'], ['⛨', '代孕费用第三方信托托管'], ['◔', '进度和文件在线可查'], ['文', '中文 · English · Español']],
    gateTitle: '捐献者库', gateLead: '为了保护捐献者的隐私，捐卵者和捐精者的档案只对签约客户开放。登录客户门户就能看到全部去身份化档案。',
    gateCount: '位捐卵者', gateCountSperm: '位捐精者', gateCountTail: '目前可以匹配', gateSee: '登录后您可以', gateItems: ['看每位捐献者的去身份化档案：年龄、身高、体重、血型、族裔、眼睛和头发颜色、学历、自我介绍、有没有成功捐献过；捐卵者另有 AMH / AFC，捐精者另有精子活力和密度', '按血型、学历、年龄、身高筛选', '收藏喜欢的捐献者，家庭成员共用一份收藏', '最多 3 位并排比较', '一键请顾问介绍，直接选会议时间'],
    gateHow: '怎么开通', gateSteps: [['约一次免费咨询', '顾问了解您的情况，说明捐卵或捐精加代孕的流程'], ['签约', '顾问为每位家庭成员开通客户门户'], ['登录查看', '在门户的"捐献者库"里看档案、收藏、比较']],
    gateSignin: '已签约？登录查看', gateBook: '约免费咨询', gateWhy: '照片、病史和家族史，在匹配阶段按捐献者同意的范围提供。',
    homeLib: '捐献者库（签约客户可见）', homeLibBody: '捐卵者和捐精者的去身份化档案，可以筛选、收藏和并排比较，登录客户门户查看。', homeLibGo: '了解捐献者库',
    planTitle: '方案自测', planLead: '回答几个问题，看看哪种方案可能适合您。只用来给您一个方向，结果不会保存；具体方案要医生看过检查结果才能定。',
    planHome: '不知道选哪个？', planHomeBody: '回答 4–5 个问题，1 分钟看看哪种方案可能适合您。', planGo: '开始自测',
    q: {
      who: ['您是', [['single_f', '单身女性'], ['couple_mf', '夫妻 / 男女伴侣'], ['couple_ff', '两位女性伴侣'], ['couple_mm', '两位男性伴侣'], ['single_m', '单身男性']]],
      goal: ['现在最想做的是', [['preserve', '先把卵子保存起来，暂时不要孩子'], ['child', '想要孩子']]],
      ageFF: '提供卵子的一方的年龄',
      age: ['准妈妈的年龄', [['u35', '35 岁以下'], ['35', '35–39 岁'], ['40', '40–44 岁'], ['45', '45 岁及以上']]],
      carry: ['准妈妈能自己怀孕吗', [['can', '可以'], ['cannot', '身体原因不能，或医生不建议'], ['unsure', '不确定']]],
      frozen: ['现在有冻好的', [['none', '没有'], ['eggs', '卵子'], ['embryos', '胚胎']]],
    },
    planResult: '可能适合您的方案', planWhy: '为什么', planBook: '带着这些回答约免费咨询', planAgain: '重新选', planNote: '这只是根据您的回答给的方向，不是医疗建议。顾问会议里会结合您的检查报告和医生意见一起看。',
    planDetail: '看这项服务',
    reason: {
      men: '两位男性或单身男性要孩子，通常需要捐卵者提供卵子，由代母孕育；精子由准爸爸提供。',
      preserve: '想推迟生育，冻卵可以把现在的卵子保存下来，将来需要时再使用。',
      preserve40: '40 岁以后卵子的数量和质量通常下降更明显，建议先做 AMH 和 B 超检查，和医生一起评估冻卵还是直接做胚胎更合适。',
      canCarry: '我们的服务以冻卵和代孕为主。能自己怀孕的话，会议里顾问会介绍合作诊所的试管方案，以及冻卵、冻胚胎的选择。',
      unsure: '能不能自己怀孕需要医生评估。先约一次会议，顾问帮您看已有的检查报告，再一起决定方向。',
      embryos: '已经有冻好的胚胎，可以直接进入代母匹配，用现有胚胎移植。',
      eggs: '已经有冻好的卵子，可以解冻受精培养成胚胎，再由代母孕育。',
      women2: '两位女性伴侣要孩子，需要捐精者提供精子。也可以一方提供卵子、另一方怀孕；能不能这样安排，会议里顾问和医生一起评估。',
      singleF: '单身女性要孩子，需要捐精者提供精子，会议里顾问会介绍怎么选捐精者。',
      ownEggs: '用自己的卵子做胚胎，由代母完成怀孕。年龄还不大的话，自己的卵子通常是首先考虑的方案。',
      age40: '40–44 岁可以先做检查看看自己的卵子情况，再和医生决定用自己的卵子还是捐卵，两种方案会议里都会说明。',
      age45: '45 岁以后用自己的卵子成功的机会通常很低，医生一般会建议考虑捐卵。',
    },
    planPrefill: '已带上您在方案自测里的回答，可以在"想说的话"里修改。',
  },
  en: {
    navPlan: 'Find my path', mcta: 'Free consultation',
    trust: [['⚖', 'Independent attorneys for each side'], ['⛨', 'Surrogacy funds held in third-party escrow'], ['◔', 'Progress and documents online'], ['文', '中文 · English · Español']],
    gateTitle: 'Donor library', gateLead: 'To protect donor privacy, egg and sperm donor profiles are open to signed clients only. Sign in to your client portal to see every de-identified profile.',
    gateCount: 'egg donors', gateCountSperm: 'sperm donors', gateCountTail: 'currently available for matching', gateSee: 'Once signed in you can', gateItems: ['See de-identified profiles: age, height, weight, blood type, ethnicity, eye and hair color, education, personal essay and any previous successful donation — plus AMH / AFC for egg donors and motility and count for sperm donors', 'Filter by blood type, education, age and height', 'Save favorites — shared by your whole family', 'Compare up to 3 side by side', 'Ask your advisor about a donor and pick a meeting time in one step'],
    gateHow: 'How to get access', gateSteps: [['Book a free consultation', 'Your advisor learns about you and explains donor-egg or donor-sperm surrogacy'], ['Sign', 'We open the client portal for each family member'], ['Sign in', 'Browse, save and compare in the portal’s donor library']],
    gateSignin: 'Already a client? Sign in', gateBook: 'Free consultation', gateWhy: 'Photos, medical and family history are shared during matching, within what the donor has consented to.',
    homeLib: 'Donor library (for clients)', homeLibBody: 'De-identified egg and sperm donor profiles, filters, favorites and side-by-side comparison — in your client portal.', homeLibGo: 'About the library',
    planTitle: 'Find my path', planLead: 'Answer a few questions to see which path may fit you. It only points you in a direction and isn’t saved; your actual plan depends on your physician’s review of your tests.',
    planHome: 'Not sure where to start?', planHomeBody: 'Answer 4–5 questions and see which path may fit you — about a minute.', planGo: 'Start',
    q: {
      who: ['You are', [['single_f', 'A single woman'], ['couple_mf', 'A couple (woman and man)'], ['couple_ff', 'Two women'], ['couple_mm', 'Two men'], ['single_m', 'A single man']]],
      goal: ['Right now you’d like to', [['preserve', 'Preserve eggs — no baby yet'], ['child', 'Have a baby']]],
      ageFF: 'Age of the partner providing the eggs',
      age: ['Intended mother’s age', [['u35', 'Under 35'], ['35', '35–39'], ['40', '40–44'], ['45', '45 or older']]],
      carry: ['Can the intended mother carry a pregnancy?', [['can', 'Yes'], ['cannot', 'No, or her physician advises against it'], ['unsure', 'Not sure']]],
      frozen: ['Do you already have frozen', [['none', 'Nothing'], ['eggs', 'Eggs'], ['embryos', 'Embryos']]],
    },
    planResult: 'Paths that may fit you', planWhy: 'Why', planBook: 'Book a free consultation with these answers', planAgain: 'Start over', planNote: 'This is a direction based on your answers, not medical advice. In your meeting we’ll look at it together with your test results and your physician’s view.',
    planDetail: 'See this service',
    reason: {
      men: 'Two men or a single man usually need an egg donor and a gestational surrogate; the intended father provides the sperm.',
      preserve: 'To delay pregnancy, egg freezing preserves today’s eggs for later use.',
      preserve40: 'After 40, egg number and quality usually decline more noticeably. We suggest AMH and ultrasound first, and deciding with your physician whether eggs or embryos make more sense.',
      canCarry: 'Our services center on egg freezing and surrogacy. If you can carry, your advisor will walk you through partner-clinic IVF options and freezing choices.',
      unsure: 'Whether you can carry is a medical assessment. Start with a meeting; your advisor will review your reports and decide next steps with you.',
      embryos: 'With frozen embryos, you can move straight to surrogate matching and transfer the embryos you have.',
      eggs: 'Frozen eggs can be thawed, fertilized and cultured into embryos, then carried by a surrogate.',
      women2: 'Two women need donor sperm. One partner may provide the eggs while the other carries; your advisor and the doctor will assess this with you.',
      singleF: 'A single woman will need donor sperm; your advisor will explain how sperm donors are chosen.',
      ownEggs: 'Create embryos with your own eggs and a surrogate carries the pregnancy. At younger ages, your own eggs are usually the first option.',
      age40: 'At 40–44, testing your own eggs first helps you and your physician choose between your eggs and donor eggs; we’ll cover both in your meeting.',
      age45: 'After 45, the chance of success with your own eggs is usually low and physicians commonly suggest donor eggs.',
    },
    planPrefill: 'Your answers from “Find my path” are included — edit them under “Anything else”.',
  },
  es: {
    navPlan: 'Mi opción', mcta: 'Consulta gratuita',
    trust: [['⚖', 'Abogados independientes para cada parte'], ['⛨', 'Fondos en fideicomiso de terceros'], ['◔', 'Avance y documentos en línea'], ['文', '中文 · English · Español']],
    gateTitle: 'Biblioteca de donantes', gateLead: 'Para proteger la privacidad de las y los donantes, los perfiles de donantes de óvulos y de esperma son solo para clientes con contrato. Inicie sesión en su portal para ver todos los perfiles anónimos.',
    gateCount: 'donantes de óvulos', gateCountSperm: 'donantes de esperma', gateCountTail: 'disponibles para match', gateSee: 'Al iniciar sesión podrá', gateItems: ['Ver perfiles anónimos: edad, estatura, peso, tipo de sangre, origen, color de ojos y cabello, estudios, ensayo personal y donación previa exitosa; además AMH / AFC en donantes de óvulos, y movilidad y concentración en donantes de esperma', 'Filtrar por tipo de sangre, estudios, edad y estatura', 'Guardar favoritas, compartidas por toda la familia', 'Comparar hasta 3 lado a lado', 'Pedir a su asesora información sobre una donante y elegir horario en un paso'],
    gateHow: 'Cómo obtener acceso', gateSteps: [['Agende una consulta gratuita', 'Su asesora conoce su caso y explica el proceso'], ['Firma', 'Abrimos el portal para cada miembro de la familia'], ['Inicie sesión', 'Vea, guarde y compare en la biblioteca del portal']],
    gateSignin: '¿Ya es cliente? Inicie sesión', gateBook: 'Consulta gratuita', gateWhy: 'Las fotos y la historia médica y familiar se comparten durante el match, dentro de lo que la donante autorizó.',
    homeLib: 'Biblioteca de donantes (clientes)', homeLibBody: 'Perfiles anónimos de donantes de óvulos y de esperma, filtros, favoritas y comparación lado a lado, en su portal.', homeLibGo: 'Sobre la biblioteca',
    planTitle: 'Mi opción', planLead: 'Responda unas preguntas para ver qué camino le puede convenir. Solo es una orientación y no se guarda; su plan real depende de la revisión médica de sus estudios.',
    planHome: '¿No sabe por dónde empezar?', planHomeBody: 'Responda 4–5 preguntas y vea qué camino le puede convenir, en un minuto.', planGo: 'Empezar',
    q: {
      who: ['Usted es', [['single_f', 'Mujer soltera'], ['couple_mf', 'Pareja (mujer y hombre)'], ['couple_ff', 'Dos mujeres'], ['couple_mm', 'Dos hombres'], ['single_m', 'Hombre soltero']]],
      goal: ['Ahora quiere', [['preserve', 'Preservar óvulos, sin bebé por ahora'], ['child', 'Tener un bebé']]],
      ageFF: 'Edad de quien aporta los óvulos',
      age: ['Edad de la madre de intención', [['u35', 'Menos de 35'], ['35', '35–39'], ['40', '40–44'], ['45', '45 o más']]],
      carry: ['¿Puede la madre de intención llevar un embarazo?', [['can', 'Sí'], ['cannot', 'No, o su médico no lo recomienda'], ['unsure', 'No sé']]],
      frozen: ['¿Ya tiene congelados', [['none', 'Nada'], ['eggs', 'Óvulos'], ['embryos', 'Embriones']]],
    },
    planResult: 'Caminos que le pueden convenir', planWhy: 'Por qué', planBook: 'Agendar consulta gratuita con estas respuestas', planAgain: 'Volver a empezar', planNote: 'Es una orientación según sus respuestas, no un consejo médico. En la reunión lo revisamos con sus estudios y la opinión de su médico.',
    planDetail: 'Ver este servicio',
    reason: {
      men: 'Dos hombres o un hombre solo suelen necesitar una donante de óvulos y una gestante; el padre de intención aporta el esperma.',
      preserve: 'Para posponer el embarazo, la congelación guarda sus óvulos de hoy para usarlos después.',
      preserve40: 'Después de los 40, la cantidad y calidad de óvulos suelen disminuir más. Sugerimos AMH y ultrasonido primero, y decidir con su médico entre óvulos o embriones.',
      canCarry: 'Nuestros servicios se centran en congelación y gestación subrogada. Si puede llevar el embarazo, su asesora le explicará opciones de FIV en clínicas asociadas.',
      unsure: 'Saber si puede llevar un embarazo requiere evaluación médica. Empiece con una reunión y su asesora revisará sus estudios.',
      embryos: 'Con embriones congelados puede pasar directo al match con una gestante y transferir los embriones que ya tiene.',
      eggs: 'Los óvulos congelados se descongelan, se fecundan y se cultivan embriones que lleva una gestante.',
      women2: 'Dos mujeres necesitan esperma de donante. Una puede aportar los óvulos y la otra llevar el embarazo; su asesora y el médico lo evaluarán con ustedes.',
      singleF: 'Una mujer soltera necesitará esperma de donante; su asesora le explicará cómo se elige al donante.',
      ownEggs: 'Se crean embriones con sus óvulos y una gestante lleva el embarazo. A menor edad, sus propios óvulos suelen ser la primera opción.',
      age40: 'Entre 40 y 44, estudiar primero sus óvulos ayuda a decidir con su médico entre óvulos propios o donados; veremos ambas opciones.',
      age45: 'Después de los 45, la probabilidad con óvulos propios suele ser baja y los médicos suelen sugerir óvulos donados.',
    },
    planPrefill: 'Incluimos sus respuestas de “Mi opción”; puede editarlas en “Algo más”.',
  },
};
for (const l of Object.keys(X)) Object.assign(T[l], X[l]);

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
const slotPicker = (box, slots, t, lang, tz, sel) => picker0(box, slots, { locale: LOCALE[lang], tz, selected: sel, noSlots: t.noSlots, chosen: t.chosen });

const logo = '<svg class="site-logo" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18.5" fill="none" stroke="#c49e64" stroke-width="1.2"/><circle cx="20" cy="20" r="15" fill="none" stroke="#c49e64" stroke-width=".5" opacity=".6"/><text x="20" y="26.5" text-anchor="middle" font-size="17" fill="#c49e64" font-family="Songti SC, Noto Serif SC, serif">麒</text></svg>';

function frame(inner, t, lang, section) {
  const links = [['services', '/services'], ['plan', '/plan'], ['profiles', '/profiles'], ['costs', '/costs'], ['faq', '/faq'], ['about', '/about']];
  const label = (k) => (k === 'plan' ? t.navPlan : k === 'profiles' ? `${t.nav.profiles} 🔒` : t.nav[k]);
  return `<div class="site" lang="${LOCALE[lang]}">
    <header class="site-top"><a href="/" class="site-brand">${logo}<span><b>美麒麟</b><small>MEQILIN</small></span></a>
      <button class="site-burger" aria-label="${esc(t.menu)}" aria-expanded="false">☰</button>
      <nav class="site-nav">${links.map(([k, h]) => `<a href="${h}" class="${section === k ? 'on' : ''}">${esc(label(k))}</a>`).join('')}
        <a href="/consult" class="cta">${esc(t.nav.consult)}</a></nav>
      <span class="grow"></span>
      <div class="site-lang">${SITE_LANGS.map(([k, l]) => `<button data-lang="${k}" class="${k === lang ? 'on' : ''}" lang="${k}">${esc(l)}</button>`).join('')}</div>
      <a href="/portal" class="site-signin">${esc(t.signin)}</a></header>
    <main id="site-main">${inner}</main>
    <footer class="site-foot"><div class="site-wrap">
      <div class="site-foot-cols">
        <div><b>${esc(t.footer)}</b><p class="small">${esc(t.footNote)}</p></div>
        <div><b>${esc(t.nav.services)}</b>${SERVICES.map((s) => `<a href="/services/${s.key}">${esc(s[lang].name)}</a>`).join('')}</div>
        <div><b>${esc(t.nav.about)}</b>${links.slice(1).map(([k, h]) => `<a href="${h}">${esc(label(k))}</a>`).join('')}<a href="/consult">${esc(t.nav.consult)}</a></div>
        <div><b>${esc(t.signin)}</b><a href="/portal">${esc(t.signin)}</a><a href="${RECRUIT}" data-ext>${esc(t.donorLink)} ↗</a><a href="/ivf">${esc(t.staff)}</a></div>
      </div>
      <div class="site-foot-bottom">© ${new Date().getFullYear()} ${esc(t.footer)}</div></div></footer>
    ${section === 'consult' ? '' : `<a href="/consult" class="m-cta">${esc(t.mcta)}</a>`}</div>`;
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
  if (/^\/profiles(\/.*)?$/.test(path)) return { section: 'profiles', page: libraryGate }; // 档案本身只在客户门户里
  if (path === '/plan') return { section: 'plan', page: planPage };
  if (path === '/costs') return { section: 'costs', page: costsPage };
  if (path === '/faq') return { section: 'faq', page: faqPage };
  if (path === '/about') return { section: 'about', page: aboutPage };
  if ((m = path.match(/^\/consult\/s\/([0-9a-f]{32})$/))) return { section: 'consult', page: (el, t, l) => statusPage(el, t, l, m[1]) };
  if ((m = path.match(/^\/consult(?:\/([a-z_]+))?$/))) return { section: 'consult', page: (el, t, l) => consultPage(el, t, l, m[1]) };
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

// 首页大图：金色同心圆和六个步骤点（纯装饰）
const heroArt = `<svg class="hero-art" viewBox="0 0 400 400" aria-hidden="true">
  ${[180, 140, 100, 60].map((r, i) => `<circle cx="200" cy="200" r="${r}" fill="none" stroke="#c49e64" stroke-width="${i === 0 ? 1.2 : 0.6}" opacity="${0.55 - i * 0.1}" ${i === 1 ? 'stroke-dasharray="2 6"' : ''}/>`).join('')}
  ${Array.from({ length: 6 }, (_, i) => { const a = (i / 6) * Math.PI * 2 - Math.PI / 2; const x = 200 + 180 * Math.cos(a); const y = 200 + 180 * Math.sin(a);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="13" fill="#0e463b" stroke="#c49e64"/><text x="${x.toFixed(1)}" y="${(y + 4.5).toFixed(1)}" text-anchor="middle" font-size="12" fill="#c49e64">${i + 1}</text>`; }).join('')}
  <text x="200" y="226" text-anchor="middle" font-size="76" fill="#c49e64" font-family="Songti SC, Noto Serif SC, serif" opacity=".9">麒</text></svg>`;

const band = (text, href, label) => `<div class="site-band"><span>${esc(text)}</span><a href="${href}" class="btn gold">${esc(label)}</a></div>`;
const accordion = (items) => `<div class="acc">${items.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>`;
const svcCard = (s, t, lang) => { const x = s[lang]; return `<article class="svc"><div class="svc-ico">${s.icon}</div><h3>${esc(x.name)}</h3><div class="svc-short">${esc(x.short)}</div>
  <p>${esc(x.body)}</p><ul>${x.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
  <div class="row wrap svc-actions"><a href="/services/${s.key}" class="btn">${esc(t.more)}</a><a href="/consult/${s.key}" class="btn ghost">${esc(t.ask)} →</a></div></article>`; };

// ───────── 首页 ─────────

async function homePage(el, t, lang) {
  el.innerHTML = `<section class="site-hero"><div class="site-wrap">
      <div class="eyebrow">${esc(t.heroEyebrow)}</div><h1>${esc(t.heroTitle)}</h1><p>${esc(t.heroBody)}</p>
      <div class="row wrap" style="gap:12px"><a href="/consult" class="btn gold lg">${esc(t.heroCta)}</a><a href="/services" class="btn ghost lg on-dark">${esc(t.heroCta2)}</a></div>
      <div class="hero-note">${esc(t.heroNote)}</div></div>${heroArt}</section>
    <div class="trust"><div class="site-wrap">${t.trust.map(([i, x]) => `<div><span>${i}</span>${esc(x)}</div>`).join('')}</div></div>
    <section class="site-sec" id="services"><div class="site-wrap">
      <h2>${esc(t.servicesTitle)}</h2><p class="lead">${esc(t.servicesBody)}</p>
      <div class="svc-grid">${SERVICES.map((s) => svcCard(s, t, lang)).join('')}</div></div></section>
    <section class="site-sec alt" id="how"><div class="site-wrap"><h2>${esc(t.howTitle)}</h2>
      <ol class="how">${t.how.map(([h, b], i) => `<li><span class="n">${i + 1}</span><b>${esc(h)}</b><span>${esc(b)}</span></li>`).join('')}</ol></div></section>
    <section class="site-sec"><div class="site-wrap"><h2>${esc(t.whyTitle)}</h2>
      <div class="why">${t.why.map(([h, b]) => `<div><b>${esc(h)}</b><p>${esc(b)}</p></div>`).join('')}</div>
      <h2 class="mt">${esc(t.portalTitle)}</h2>
      <div class="portal-feat">${t.portal.map(([h, b], i) => `<div><span class="pf-ico">${['◔', '▦', '▤', '✆'][i]}</span><b>${esc(h)}</b><p>${esc(b)}</p></div>`).join('')}</div></div></section>
    <section class="site-sec alt"><div class="site-wrap duo">
      <a href="/plan" class="duo-card plan"><span class="duo-ico">?</span><b>${esc(t.planHome)}</b><p>${esc(t.planHomeBody)}</p><span class="duo-go">${esc(t.planGo)} →</span></a>
      <a href="/profiles" class="duo-card lib"><span class="duo-ico">🔒</span><b>${esc(t.homeLib)}</b><p>${esc(t.homeLibBody)}</p><span class="duo-go">${esc(t.homeLibGo)} →</span></a></div></section>
    <section class="site-sec"><div class="site-wrap narrow"><div class="row wrap sec-head"><h2>${esc(t.faqTitle)}</h2><span class="grow"></span><a href="/faq" class="btn ghost">${esc(t.faqAll)} →</a></div>
      ${accordion(FAQ[lang].flatMap(([, qs]) => qs.slice(0, 1)).slice(0, 5))}
      ${band(t.formBody, '/consult', t.heroCta)}
      <div class="site-donor"><span>${esc(t.donorBand)}</span> <a href="${RECRUIT}" data-ext>${esc(t.donorLink)} ↗</a></div></div></section>`;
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

// ───────── 捐卵者库（要登录）、方案自测 ─────────

async function libraryGate(el, t, lang) {
  const info = await api.get('/public/site').catch(() => ({}));
  const ghost = Array.from({ length: 6 }, () => '<div class="ghost-card"><i></i><i></i><i></i><i class="short"></i></div>').join('');
  el.innerHTML = `<section class="site-sec page-head"><div class="site-wrap">
    <div class="lib-gate"><div>
      <div class="eyebrow">🔒 ${esc(t.signin)}</div><h1 class="site-h1">${esc(t.gateTitle)}</h1><p class="lead">${esc(t.gateLead)}</p>
      ${info.donors || info.sperm_donors ? `<div class="gate-count"><b>${info.donors || 0}</b><span>${esc(t.gateCount)}</span>${info.sperm_donors ? `<b>${info.sperm_donors}</b><span>${esc(t.gateCountSperm)}</span>` : ''}<span class="muted">${esc(t.gateCountTail)}</span></div>` : ''}
      <h2 class="mt">${esc(t.gateSee)}</h2><ul class="ticks">${t.gateItems.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <div class="row wrap" style="gap:12px;margin-top:26px"><a href="/portal" class="btn gold lg">${esc(t.gateSignin)}</a><a href="/consult/donor_egg_surrogacy" class="btn ghost lg">${esc(t.gateBook)}</a></div>
      <p class="muted small mt">${esc(t.gateWhy)}</p></div>
      <div class="gate-preview" aria-hidden="true"><div class="ghost-grid">${ghost}</div><div class="gate-lock"><span>🔒</span>${esc(t.gateSignin)}</div></div></div>
    <h2 class="mt">${esc(t.gateHow)}</h2><ol class="how">${t.gateSteps.map(([h, b], i) => `<li><span class="n">${i + 1}</span><b>${esc(h)}</b><span>${esc(b)}</span></li>`).join('')}</ol>
    </div></section>`;
}

/** 方案自测：按回答给出建议的服务和原因（只是方向，以医生意见为准） */
export function planAdvice(a) {
  const r = planAdvice0(a);
  const noMan = a.who === 'couple_ff' || a.who === 'single_f';
  if (!r || !noMan || a.goal !== 'child' || a.frozen === 'embryos') return r;
  // 没有男伴侣：用自己卵子的方案换成"捐精 + 代孕"，并说明需要捐精
  r.keys = r.keys.map((k) => (k === 'own_egg_surrogacy' ? 'donor_sperm_surrogacy' : k));
  r.why.push(a.who === 'couple_ff' ? 'women2' : 'singleF');
  return r;
}
function planAdvice0(a) {
  const men = a.who === 'couple_mm' || a.who === 'single_m';
  if (men) return { keys: ['donor_egg_surrogacy'], why: ['men'] };
  if (!a.goal) return null;
  if (a.goal === 'preserve') return a.age === '40' || a.age === '45' ? { keys: ['freeze', 'consult'], why: ['preserve', 'preserve40'] } : { keys: ['freeze'], why: ['preserve'] };
  if (!a.carry) return null;
  if (a.carry === 'can') return { keys: ['consult'], why: ['canCarry'] };
  if (a.carry === 'unsure') return { keys: ['consult'], why: ['unsure'] };
  if (!a.frozen) return null;
  if (a.frozen === 'embryos') return { keys: ['own_egg_surrogacy'], why: ['embryos'] };
  if (a.frozen === 'eggs') return { keys: ['own_egg_surrogacy'], why: ['eggs'] };
  if (a.age === '45') return { keys: ['donor_egg_surrogacy'], why: ['age45'] };
  if (a.age === '40') return { keys: ['own_egg_surrogacy', 'donor_egg_surrogacy'], why: ['age40'] };
  return { keys: ['own_egg_surrogacy'], why: ['ownEggs'] };
}
const planQuestions = (a) => {
  const men = a.who === 'couple_mm' || a.who === 'single_m';
  if (!a.who || men) return ['who'];
  const qs = ['who', 'goal', 'age'];
  if (a.goal === 'child') qs.push('carry');
  if (a.goal === 'child' && a.carry === 'cannot') qs.push('frozen');
  return qs;
};

async function planPage(el, t, lang) {
  const a = {};
  const draw = () => {
    const qs = planQuestions(a);
    const done = qs.every((k) => a[k]);
    const adv = done ? planAdvice(a) : null;
    el.innerHTML = `<section class="site-sec page-head"><div class="site-wrap narrow"><h1 class="site-h1">${esc(t.planTitle)}</h1><p class="lead">${esc(t.planLead)}</p>
      <div class="quiz">${qs.map((k, i) => { const [label0, opts] = t.q[k]; const label = k === 'age' && a.who === 'couple_ff' ? t.q.ageFF : label0; return `<div class="qz"><div class="qz-h"><span class="qz-n">${i + 1}</span>${esc(label)}</div>
        <div class="qz-opts">${opts.map(([v, l]) => `<button type="button" data-q="${k}" data-v="${v}" class="${a[k] === v ? 'on' : ''}">${esc(l)}</button>`).join('')}</div></div>`; }).join('')}</div>
      ${adv ? `<div class="plan-out" id="plan-out"><h2>${esc(t.planResult)}</h2>
        <div class="plan-cards">${adv.keys.map((k) => `<div class="plan-card"><div class="svc-ico">${SERVICE[k].icon}</div><b>${esc(SERVICE[k][lang].name)}</b><span>${esc(SERVICE[k][lang].short)}</span>
          <a href="/services/${k}">${esc(t.planDetail)} →</a></div>`).join('')}</div>
        <div class="plan-why"><b>${esc(t.planWhy)}</b>${adv.why.map((w) => `<p>${esc(t.reason[w])}</p>`).join('')}</div>
        <p class="muted small">${esc(t.planNote)}</p>
        <div class="row wrap" style="gap:10px"><button class="btn gold lg" id="plan-book">${esc(t.planBook)}</button><button class="btn ghost" id="plan-again">${esc(t.planAgain)}</button></div></div>` : ''}
      </div></section>`;
    el.querySelector('.quiz').onclick = (e) => {
      const b = e.target.closest('[data-q]'); if (!b) return;
      a[b.dataset.q] = b.dataset.v;
      for (const k of Object.keys(a)) if (!planQuestions(a).includes(k)) delete a[k]; // 改了前面的回答，后面不再需要的问题清掉
      draw();
      el.querySelector('#plan-out')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    if (adv) {
      el.querySelector('#plan-again').onclick = () => { for (const k of Object.keys(a)) delete a[k]; draw(); };
      el.querySelector('#plan-book').onclick = () => {
        const summary = `${t.planTitle}: ${qs.map((k) => t.q[k][1].find(([v]) => v === a[k])?.[1]).join(' · ')}`;
        try { sessionStorage.setItem('mq_plan', JSON.stringify({ services: adv.keys, note: summary })); } catch { /* 无痕模式：不带 */ }
        nav(`/consult/${adv.keys[0]}`);
      };
    }
  };
  draw();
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

// ───────── 约会议 ─────────

const radios = (name, opts, sel = '') => `<div class="chips">${opts.map(([v, l]) => `<label class="chip"><input type="radio" name="${name}" value="${v}" ${v === sel ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;

async function consultPage(el, t, lang, pre) {
  let plan = null;
  try { plan = JSON.parse(sessionStorage.getItem('mq_plan') || 'null'); sessionStorage.removeItem('mq_plan'); } catch { /* 无痕模式 */ }
  const preKeys = plan?.services?.length ? plan.services : [pre];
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
    ${plan ? `<div class="notice gold-note">✓ ${esc(t.planPrefill)}</div>` : ''}
    <form id="cf" class="site-form" novalidate>
      <input type="text" name="website" tabindex="-1" autocomplete="off" class="hp" aria-hidden="true">
      <fieldset><legend>1 · ${esc(t.s1)}</legend><div class="svc-pick">${SERVICES.map((s) => `<label class="pick"><input type="checkbox" name="services" value="${s.key}" ${preKeys.includes(s.key) ? 'checked' : ''}>
        <span><b>${esc(s[lang].name)}</b><small>${esc(s[lang].short)}</small></span></label>`).join('')}</div></fieldset>
      <fieldset><legend>2 · ${esc(t.s4)}</legend>
        <div class="g2"><div class="field"><span>${esc(t.method)}</span>${radios('method', MEETING_METHODS.map((k) => [k, t.methods[k]]), lang === 'zh' ? 'wechat' : 'zoom')}</div>
          <label class="field"><span>${esc(t.tz)}</span><select class="input" name="tz">${tzs.map((z) => `<option value="${z}" ${z === tz ? 'selected' : ''}>${esc(tzLabel(z, LOCALE[lang]))}</option>`).join('')}</select></label></div>
        <label class="field"><span>${esc(t.topic)}</span><input class="input" name="topic" maxlength="200" placeholder="${esc(t.topicPh)}"></label>
        <div id="pick-wrap"><div class="field"><span>${esc(t.pickSlot)} <small class="muted">${esc(t.slotNote)}</small></span><div id="slots" class="slots"><div class="muted">${esc(t.loadingSlots)}</div></div></div>
          <div class="small slot-alt">${esc(t.noneFit)} <a href="#" id="to-propose">${esc(t.propose)}</a></div></div>
        <div id="propose" hidden><div class="small"><a href="#" id="to-slots">${esc(t.backToSlots)}</a></div>
          <div class="field"><span>${esc(t.slots)}</span><div class="g3">${[0, 1, 2].map((i) => `<input class="input" type="datetime-local" name="slot${i}" step="900">`).join('')}</div></div>
          <label class="row small" style="gap:8px"><input type="checkbox" name="any_time"> ${esc(t.anyTime)}</label></div></fieldset>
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
        <label class="field"><span>${esc(t.note)}</span><textarea class="input" name="note" rows="3" maxlength="2000" placeholder="${esc(t.notePh)}">${plan?.note ? esc(plan.note) : ''}</textarea></label></fieldset>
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
      about: { age: f.age.value ? Number(f.age.value) : undefined, ivf_before: one('ivf_before'), frozen: one('frozen'), start: one('start'), note: f.note.value },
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
