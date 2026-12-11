// 捐卵者 / 捐精者库只在客户门户里看（登录的客户）：给去身份化的几项——年龄、身高、体重、BMI、血型、族裔、眼睛和头发颜色、学历、AMH、AFC、自我介绍、
// 是否有过成功捐献、捐过几次。不给：姓名、联系方式、学校、职业（可能认出本人）、补偿金额（顾问按方案说明）。后端和在线演示共用。
// 捐精者另外给精液检查的两项：活力（motility）、密度（count）
export const LIBRARY_KEYS = ['age', 'height_cm', 'weight_kg', 'bmi', 'blood', 'ethnicity', 'eyes', 'hair', 'education', 'amh', 'afc', 'motility', 'count', 'open_id', 'bio'];

export function libraryDonor(d) {
  const p = d.profile || {};
  const profile = Object.fromEntries(LIBRARY_KEYS.filter((k) => p[k] !== undefined && p[k] !== null && p[k] !== '').map((k) => [k, k === 'bio' ? String(p[k]).slice(0, 1500) : p[k]]));
  return { code: d.code, kind: d.kind === 'sperm' ? 'sperm' : 'egg', region: d.region || null, proven: Boolean(d.proven), cycles_done: Number(d.cycles_done) || 0, profile };
}

// 档案里的值有的是中文（种子数据、员工录的），有的是英文选项：网站按访客语言显示
const V = {
  东亚裔: { en: 'East Asian', es: 'Asiática oriental' }, 东南亚裔: { en: 'Southeast Asian', es: 'Asiática del sudeste' }, 白人: { en: 'White', es: 'Blanca' },
  '东亚裔 / 白人': { en: 'East Asian / White', es: 'Asiática oriental / Blanca' }, 华裔: { en: 'Chinese', es: 'China' },
  深棕: { en: 'Dark brown', es: 'Castaño oscuro' }, 浅棕: { en: 'Light brown', es: 'Castaño claro' }, 金: { en: 'Blonde', es: 'Rubio' },
  棕: { en: 'Brown', es: 'Café' }, 黑: { en: 'Black', es: 'Negro' }, 褐: { en: 'Hazel', es: 'Avellana' }, 蓝: { en: 'Blue', es: 'Azul' }, 绿: { en: 'Green', es: 'Verde' },
  Brown: { zh: '棕', es: 'Café' }, Black: { zh: '黑', es: 'Negro' }, Hazel: { zh: '褐', es: 'Avellana' }, Green: { zh: '绿', es: 'Verde' }, Blue: { zh: '蓝', es: 'Azul' }, Gray: { zh: '灰', es: 'Gris' },
  'Dark brown': { zh: '深棕', es: 'Castaño oscuro' }, 'Light brown': { zh: '浅棕', es: 'Castaño claro' }, Blonde: { zh: '金', es: 'Rubio' }, Red: { zh: '红', es: 'Pelirrojo' },
  'High school': { zh: '高中', es: 'Preparatoria' }, 'Some college': { zh: '大学在读', es: 'Universidad (en curso)' }, Associate: { zh: '大专', es: 'Técnico superior' },
  Bachelor: { zh: '本科', es: 'Licenciatura' }, Master: { zh: '硕士', es: 'Maestría' }, Doctorate: { zh: '博士', es: 'Doctorado' },
  本科: { en: 'Bachelor’s', es: 'Licenciatura' }, 硕士: { en: 'Master’s', es: 'Maestría' }, 博士: { en: 'Doctorate', es: 'Doctorado' }, 本科在读: { en: 'Undergraduate (in progress)', es: 'Licenciatura (en curso)' },
  心理学: { en: 'Psychology', es: 'Psicología' }, 计算机: { en: 'Computer science', es: 'Informática' }, 护理: { en: 'Nursing', es: 'Enfermería' }, 会计: { en: 'Accounting', es: 'Contabilidad' },
  生物: { en: 'Biology', es: 'Biología' }, 教育: { en: 'Education', es: 'Educación' }, 工程: { en: 'Engineering', es: 'Ingeniería' }, 金融: { en: 'Finance', es: 'Finanzas' },
  传媒: { en: 'Communications', es: 'Comunicación' }, 艺术: { en: 'Art', es: 'Arte' }, 公共卫生: { en: 'Public health', es: 'Salud pública' },
};
/** 一个值按语言显示；"本科 · 心理学"这种分段翻 */
export function tv(v, lang) {
  if (v === undefined || v === null) return '';
  const s = String(v);
  return s.split(' · ').map((part) => (V[part]?.[lang] ?? part)).join(' · ');
}
