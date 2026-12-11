// 完整申请：6 个部分 + 照片 + 签名。前端画表单、后端校验、后台显示都用这一份定义。
// 字段：k、label、type（text / textarea / select / multi / yesno / number / school / relatives / siblings）、options、
// optional、max、min、kind（只对 egg / sperm）、when(answers, type)（条件题）、details（选"是"时追问"请说明"）、identifying（不给目录看）
const YESNO_DETAIL = (k, label, extra = {}) => [{ k, label, type: 'yesno', details: true, ...extra }];

export const RACES = ['American Indian or Alaska Native', 'Asian', 'Black or African American', 'Hispanic or Latino', 'Middle Eastern or North African', 'Native Hawaiian or Pacific Islander', 'White', 'Prefer not to say'];
export const ANCESTRY = ['Chinese', 'Korean', 'Japanese', 'Vietnamese', 'Filipino', 'Indian', 'Pakistani', 'Thai', 'Indonesian', 'Taiwanese', 'Mexican', 'Puerto Rican', 'Cuban',
  'Colombian', 'Brazilian', 'Argentinian', 'English', 'Irish', 'Scottish', 'Welsh', 'German', 'French', 'Italian', 'Spanish', 'Portuguese', 'Dutch', 'Swedish', 'Norwegian',
  'Danish', 'Polish', 'Russian', 'Ukrainian', 'Greek', 'Armenian', 'Persian', 'Arab', 'Turkish', 'Jewish (Ashkenazi)', 'Jewish (Sephardic)', 'African American', 'Nigerian',
  'Ethiopian', 'Native American', "Don't know"];
export const EYE = ['Black', 'Brown', 'Hazel', 'Green', 'Blue', 'Gray', 'Other'];
export const HAIR = ['Black', 'Dark brown', 'Light brown', 'Blonde', 'Red', 'Gray', 'Other'];
export const BLOOD = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', "Don't know"];
const EDU_LEVELS = ['Less than high school', 'High school', 'Some college', 'Associate', "Bachelor's", "Master's", 'Doctorate', 'Professional (MD, JD…)', "Don't know"];
const OCCUPATIONS = ['Accountant', 'Artist', 'Business owner', 'Clerical', 'Construction', 'Doctor', 'Engineer', 'Farmer', 'Finance', 'Healthcare', 'Homemaker', 'IT / software',
  'Lawyer', 'Manager', 'Manufacturing', 'Military', 'Nurse', 'Police / fire', 'Retired', 'Sales', 'Scientist', 'Service industry', 'Skilled trade', 'Student', 'Teacher',
  'Transportation', 'Unemployed', 'Other', "Don't know"];
const MAJORS = ['Accounting', 'Anthropology', 'Architecture', 'Art', 'Biology', 'Business', 'Chemistry', 'Communications', 'Computer science', 'Criminal justice', 'Dance',
  'Economics', 'Education', 'Engineering', 'English', 'Environmental science', 'Film', 'Finance', 'History', 'Journalism', 'Kinesiology', 'Languages', 'Law', 'Marketing',
  'Mathematics', 'Music', 'Neuroscience', 'Nursing', 'Philosophy', 'Physics', 'Political science', 'Pre-med', 'Psychology', 'Public health', 'Sociology', 'Theater', 'Other'];
const SUBJECTS = ['Math', 'Science', 'English / writing', 'History', 'Languages', 'Art', 'Music', 'Computer science', 'Business', 'Social sciences', 'Physical education', 'Drama', 'Other'];
export const CONDITIONS = ['Asthma', 'Diabetes', 'Epilepsy / seizures', 'Heart condition', 'High blood pressure', 'Thyroid disorder', 'Autoimmune disease', 'Cancer',
  'Depression', 'Anxiety', 'Bipolar disorder', 'ADHD', 'Eating disorder', 'Migraines', 'Kidney disease', 'None of these'];
export const FAMILY_GROUPS = [
  ['fam_cancer', 'Cancer', ['Breast', 'Ovarian', 'Colon', 'Prostate', 'Lung', 'Skin / melanoma', 'Leukemia / lymphoma', 'Other cancer']],
  ['fam_heart', 'Heart and circulation', ['Heart attack before 55', 'High blood pressure', 'Stroke', 'Congenital heart defect', 'High cholesterol']],
  ['fam_blood', 'Blood and immune system', ['Sickle cell', 'Thalassemia', 'Hemophilia', 'Lupus', 'Rheumatoid arthritis']],
  ['fam_lungs', 'Lungs and breathing', ['Asthma', 'Cystic fibrosis', 'COPD / emphysema']],
  ['fam_digestive', 'Digestive system and liver', ['Crohn\'s / colitis', 'Celiac disease', 'Liver disease']],
  ['fam_hormones', 'Hormones and metabolism', ['Diabetes type 1', 'Diabetes type 2', 'Thyroid disease', 'Obesity']],
  ['fam_brain', 'Brain and nervous system', ['Alzheimer\'s / dementia', 'Epilepsy', 'Multiple sclerosis', 'Parkinson\'s', 'Autism', 'Intellectual disability']],
  ['fam_mental', 'Mental health', ['Depression', 'Bipolar disorder', 'Schizophrenia', 'Addiction', 'Suicide']],
  ['fam_genetic', 'Genetic and birth conditions', ['Down syndrome', 'Spina bifida', 'Cleft lip / palate', 'Muscular dystrophy', 'Tay-Sachs', 'Hearing loss from birth', 'Blindness from birth']],
].map(([k, label, opts]) => ({ k, label, type: 'multi', options: [...opts, 'None of these'] }));
export const RELATIVES = [['mother', 'Mother'], ['father', 'Father'], ['maternal_grandmother', 'Maternal grandmother'], ['maternal_grandfather', 'Maternal grandfather'],
  ['paternal_grandmother', 'Paternal grandmother'], ['paternal_grandfather', 'Paternal grandfather']];
export const RELATIVE_COLS = [
  { k: 'living', label: 'Living?', type: 'select', options: ['Living', 'Deceased', 'Unknown'] },
  { k: 'age', label: 'Age (or age at death)', type: 'text', max: 10 },
  { k: 'height', label: 'Height', type: 'text', max: 10, hint: `5'6"` },
  { k: 'eyes', label: 'Eyes', type: 'select', options: EYE.concat("Don't know") },
  { k: 'hair', label: 'Hair', type: 'select', options: HAIR.concat("Don't know") },
  { k: 'ethnicity', label: 'Ethnicity', type: 'text', max: 80 },
  { k: 'education', label: 'Education', type: 'select', options: EDU_LEVELS },
  { k: 'occupation', label: 'Occupation', type: 'select', options: OCCUPATIONS },
];

const anyReal = (v) => Array.isArray(v) && v.some((x) => x !== 'None of these');

// 开放身份：孩子满 18 岁后能不能联系捐精者（美麒麟档案里存中文，客户门户捐献者库显示）
export const OPEN_IDENTITY = ['Yes', 'No', 'Not sure yet'];
const OPEN_IDENTITY_ZH = { Yes: '愿意', No: '不愿意', 'Not sure yet': '还没决定' };

export const SECTIONS = [
  { k: 'personal', title: 'Personal background', zh: '个人背景', intro: 'Help intended parents get to know you.', fields: [
    { k: 'occupation', label: 'Occupation or field of study', type: 'text', max: 120 },
    { k: 'hobbies', label: 'Hobbies and interests', type: 'textarea', max: 1500 },
    { k: 'personality', label: 'Describe your personality', type: 'textarea', max: 1500 },
    { k: 'why', label: 'Why would you like to become a donor?', type: 'textarea', max: 1500 },
    { k: 'birthplace', label: 'Place of birth (city, country)', type: 'text', max: 120, identifying: true },
    { k: 'marital', label: 'Marital status', type: 'select', options: ['Single', 'In a relationship', 'Married', 'Divorced', 'Separated', 'Widowed'] },
    { k: 'race', label: 'Race', type: 'multi', options: RACES },
    { k: 'maternal_ancestry', label: "Mother's side ancestry", type: 'multi', options: ANCESTRY },
    { k: 'paternal_ancestry', label: "Father's side ancestry", type: 'multi', options: ANCESTRY },
    { k: 'religion', label: 'Religion', type: 'select', options: ['None', 'Christian', 'Catholic', 'Jewish', 'Muslim', 'Hindu', 'Buddhist', 'Spiritual, not religious', 'Other', 'Prefer not to say'] },
    { k: 'religion_role', label: 'Role of religion in your family', type: 'text', max: 300, optional: true },
    { k: 'upbringing', label: 'Tell us about your upbringing', type: 'textarea', max: 1500 },
    { k: 'talents', label: 'Special skills and talents', type: 'textarea', max: 1500 },
    { k: 'message', label: 'A message to intended parents', type: 'textarea', max: 2000 },
    { k: 'relationship', label: 'Future contact preference', type: 'select', options: ['Anonymous', 'Semi-open', 'Open', 'Not sure yet'] },
  ] },
  { k: 'education', title: 'Education & career', zh: '学历与职业', intro: 'Schools are kept private — intended parents only see your degree and major.', fields: [
    { k: 'schools', label: 'Colleges or universities', type: 'school', identifying: true },
    { k: 'major', label: 'Major', type: 'select', options: MAJORS },
    { k: 'subjects', label: 'Strongest subjects', type: 'multi', options: SUBJECTS },
    { k: 'gpa', label: 'GPA', type: 'select', options: ['3.8–4.0', '3.5–3.7', '3.0–3.4', '2.5–2.9', 'Below 2.5', "Don't know"], optional: true },
    { k: 'test_scores', label: 'SAT / ACT', type: 'text', max: 60, optional: true },
    { k: 'achievements', label: 'Achievements and awards', type: 'textarea', max: 1500, optional: true },
    { k: 'employment', label: 'Employment status', type: 'select', options: ['Employed full-time', 'Employed part-time', 'Self-employed', 'Student', 'Student and working', 'Military', 'Homemaker', 'Not currently working'] },
    { k: 'career_goals', label: 'Career goals', type: 'textarea', max: 1500 },
  ] },
  { k: 'physical', title: 'Physical characteristics', zh: '外貌特征', intro: 'Used only for anonymous profile matching.', fields: [
    { k: 'eyes', label: 'Eye color', type: 'select', options: EYE },
    { k: 'hair', label: 'Natural hair color', type: 'select', options: HAIR },
    { k: 'hair_texture', label: 'Hair texture', type: 'select', options: ['Straight', 'Wavy', 'Curly', 'Coily'] },
    { k: 'skin', label: 'Skin tone', type: 'select', options: ['Very fair', 'Fair', 'Medium', 'Olive', 'Brown', 'Dark'] },
    { k: 'build', label: 'Build', type: 'select', options: ['Slim', 'Athletic', 'Average', 'Curvy / stocky'] },
    { k: 'blood', label: 'Blood type', type: 'select', options: BLOOD },
    { k: 'handedness', label: 'Handedness', type: 'select', options: ['Right', 'Left', 'Both'] },
    ...YESNO_DETAIL('vision', 'Do you wear glasses or contacts, or have you had laser eye surgery?'),
    { k: 'features', label: 'Other features (dimples, freckles…)', type: 'text', max: 300, optional: true },
  ] },
  { k: 'medical', title: 'Personal medical history', zh: '个人病史', intro: 'Confidential — shared only with our medical team and partner clinics.', fields: [
    { k: 'conditions', label: 'Have you ever had any of these?', type: 'multi', options: CONDITIONS },
    { k: 'conditions_details', label: 'Please describe each condition', type: 'textarea', max: 3000, when: (a) => anyReal(a.conditions) },
    ...YESNO_DETAIL('medications', 'Are you currently taking any medications?'),
    ...YESNO_DETAIL('surgeries', 'Have you had any surgeries or hospital stays?'),
    ...YESNO_DETAIL('allergies', 'Do you have any allergies?'),
    ...YESNO_DETAIL('mental_health', 'Have you ever been treated for a mental health condition?'),
    ...YESNO_DETAIL('drugs', 'Have you used recreational drugs in the past 12 months?'),
    ...YESNO_DETAIL('tattoo', 'Tattoo or piercing in the past 12 months?'),
    ...YESNO_DETAIL('ever_smoked', 'Have you ever smoked or vaped?'),
    ...YESNO_DETAIL('injected', 'Have you (or a partner) ever injected drugs not prescribed by a doctor?'),
    ...YESNO_DETAIL('transfusion', 'Have you ever had a blood transfusion?'),
    ...YESNO_DETAIL('doctor_care', 'Are you currently under a doctor\'s care?'),
    ...YESNO_DETAIL('anesthesia', 'Have you ever had problems with anesthesia?'),
    { k: 'alcohol', label: 'Alcohol', type: 'select', options: ['None', 'Occasional', 'Weekly', 'Daily'] },
    { k: 'teeth', label: 'Dental health', type: 'select', options: ['Excellent', 'Good', 'Some issues', 'Significant issues'] },
    { k: 'hearing', label: 'Hearing', type: 'select', options: ['Normal', 'Some loss', 'Significant loss'] },
  ] },
  { k: 'family', title: 'Family medical history', zh: '家族病史', intro: 'Answer as best you can — "Unknown" is okay.', fields: [
    ...YESNO_DETAIL('adopted', 'Were you adopted?'),
    { k: 'relatives', label: 'Parents and grandparents', type: 'relatives' },
    { k: 'sibling_count', label: 'How many siblings do you have?', type: 'number', min: 0, max: 20 },
    { k: 'siblings', label: 'Siblings', type: 'siblings', when: (a) => Number(a.sibling_count) > 0 },
    ...FAMILY_GROUPS,
    { k: 'family_details', label: 'For each condition: which relative, and their age at diagnosis', type: 'textarea', max: 3000, when: (a) => FAMILY_GROUPS.some((g) => anyReal(a[g.k])) },
    { k: 'premature_baldness', label: 'Premature baldness in the family?', type: 'yesno' },
    { k: 'premature_graying', label: 'Premature graying in the family?', type: 'yesno' },
    ...YESNO_DETAIL('family_other', 'Anything else about your family\'s health we should know?'),
  ] },
  { k: 'reproductive', title: 'Reproductive health', zh: '生育健康', intro: 'Confidential — required by FDA and partner clinics.', fields: [
    { k: 'first_period', label: 'Age at first period', type: 'number', min: 8, max: 20, kind: 'egg' },
    { k: 'cycle_length', label: 'Usual cycle length (days)', type: 'number', min: 15, max: 60, kind: 'egg' },
    { k: 'pregnancies', label: 'Number of pregnancies', type: 'number', min: 0, max: 20, kind: 'egg' },
    { k: 'pregnancies_details', label: 'Please describe (outcome, year)', type: 'textarea', max: 1500, kind: 'egg', when: (a) => Number(a.pregnancies) > 0 },
    { k: 'live_births', label: 'Number of live births', type: 'number', min: 0, max: 20, kind: 'egg' },
    { k: 'breastfeeding', label: 'Are you currently breastfeeding?', type: 'yesno', kind: 'egg' },
    { k: 'last_pap', label: 'Last Pap smear', type: 'select', options: ['Within 1 year', '1–2 years', '2–3 years', 'More than 3 years', 'Never', "Don't know"], kind: 'egg' },
    ...YESNO_DETAIL('abnormal_pap', 'Have you ever had an abnormal Pap smear?', { kind: 'egg' }),
    { k: 'children', label: 'Number of biological children', type: 'number', min: 0, max: 50, kind: 'sperm' },
    { k: 'children_details', label: 'Please describe', type: 'textarea', max: 1500, kind: 'sperm', when: (a) => Number(a.children) > 0 },
    ...YESNO_DETAIL('vasectomy', 'Have you had a vasectomy?', { kind: 'sperm' }),
    ...YESNO_DETAIL('semen_before', 'Have you had a semen analysis before?', { kind: 'sperm' }),
    { k: 'open_identity', label: 'Would you be open to a donor-conceived child contacting you after they turn 18? Families will see your answer.', type: 'select', options: OPEN_IDENTITY, kind: 'sperm' },
    ...YESNO_DETAIL('sti', 'Have you ever had a sexually transmitted infection?'),
    ...YESNO_DETAIL('repro_conditions', 'Any reproductive conditions (endometriosis, PCOS, varicocele…)?'),
    { k: 'children_healthy', label: 'Were your children born healthy?', type: 'yesno', when: (a, t) => Number(t === 'egg' ? a.live_births : a.children) > 0 },
    { k: 'children_healthy_details', label: 'Please describe', type: 'textarea', max: 1500, when: (a, t) => Number(t === 'egg' ? a.live_births : a.children) > 0 && a.children_healthy === 'no' },
    { k: 'orientation', label: 'Sexual orientation (FDA screening requires this)', type: 'select', options: ['Straight', 'Gay or lesbian', 'Bisexual', 'Other', 'Prefer not to say'] },
    { k: 'partners_6mo', label: 'Sexual partners in the past 6 months', type: 'number', min: 0, max: 100 },
    { k: 'unprotected_new', label: 'Unprotected sex with a new partner in the past 6 months?', type: 'yesno' },
    ...YESNO_DETAIL('genetic_testing', 'Have you had genetic testing?'),
    { k: 'donation_history', label: 'Previous donation details', type: 'textarea', max: 1500, optional: true },
  ] },
];
export const SECTION_KEYS = SECTIONS.map((s) => s.k);

/** 这个人（捐卵 / 捐精）要回答的字段，包含"请说明"追问 */
export function fieldsFor(section, type, answers = {}) {
  const out = [];
  for (const f of section.fields) {
    if (f.kind && f.kind !== type) continue;
    if (f.when && !f.when(answers, type)) continue;
    out.push(f);
    if (f.details && answers[f.k] === 'yes') out.push({ k: `${f.k}_details`, label: '↳ If yes, please describe', type: 'textarea', max: 1500, follow: true });
  }
  return out;
}

const empty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** 只留现在该回答的字段（条件不成立的追问丢掉），字符串截断 */
export function cleanAnswers(sectionKey, raw = {}, type) {
  const section = SECTIONS.find((s) => s.k === sectionKey);
  if (!section) return {};
  const out = {};
  for (const f of fieldsFor(section, type, raw)) {
    const v = raw[f.k];
    if (empty(v)) continue;
    if (f.type === 'multi') out[f.k] = (Array.isArray(v) ? v : [v]).filter((x) => f.options.includes(x));
    else if (f.type === 'school') out[f.k] = (Array.isArray(v) ? v : []).map((x) => String(x || '').trim().slice(0, 120)).filter(Boolean).slice(0, 8);
    else if (f.type === 'relatives' || f.type === 'siblings') out[f.k] = v;
    else if (f.type === 'number') { const n = Number(v); if (Number.isFinite(n)) out[f.k] = n; }
    else if (f.type === 'yesno') { if (v === 'yes' || v === 'no') out[f.k] = v; }
    else out[f.k] = String(v).slice(0, f.max || 300);
  }
  return out;
}

/** 严格检查（点"完成这一部分"时）：返回 { field: 错误 }，空对象 = 通过 */
export function validateSection(sectionKey, a = {}, type) {
  const section = SECTIONS.find((s) => s.k === sectionKey);
  const errors = {};
  for (const f of fieldsFor(section, type, a)) {
    const v = a[f.k];
    if (f.optional) continue;
    if (f.type === 'relatives') {
      const miss = RELATIVES.filter(([rk]) => !v?.[rk]?.living);
      if (miss.length) errors[f.k] = `Fill in at least "Living?" for: ${miss.map(([, l]) => l).join(', ')}`;
      continue;
    }
    if (f.type === 'siblings') {
      const n = Math.min(Number(a.sibling_count) || 0, 4);
      const rows = Array.isArray(v) ? v : [];
      if (rows.filter((r) => r?.relation && r?.living).length < n) errors[f.k] = `Tell us about ${n === 1 ? 'your sibling' : `${n} siblings`} (relation and "Living?")`;
      continue;
    }
    if (empty(v)) { errors[f.k] = 'Required'; continue; }
    if (f.type === 'number' && ((f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max))) errors[f.k] = `Between ${f.min} and ${f.max}`;
    if (f.type === 'multi' && v.includes('None of these') && v.length > 1) errors[f.k] = '"None of these" can\'t be combined with other answers';
  }
  return errors;
}

/** 进度：6 个部分 + 照片 + 签名 */
export function progressOf(full, photoCount) {
  const done = (full?.completed_sections || []).filter((k) => SECTION_KEYS.includes(k)).length + (photoCount >= 3 ? 1 : 0) + (full?.signed_at ? 1 : 0);
  return { done, total: SECTION_KEYS.length + 2, pct: Math.round((done / (SECTION_KEYS.length + 2)) * 100) };
}

export const DISCLOSURE_VERSION = '2026-11-20';
export const DISCLOSURE_TEXT = `I understand that egg and sperm donation involve medical screening, medications and procedures that carry risks, which partner clinics will explain to me before I consent to anything. I confirm that I have answered the health questions honestly and completely to the best of my knowledge, and that I will tell my coordinator if anything changes. I understand that untrue or incomplete health information could put a future child's health at risk.`;
export const CERTIFY_TEXT = 'I certify that the information in this application is true and complete. I agree that MeQilin may share it with partner clinics and agencies for screening and matching, and that an anonymous version of my profile (without my name, contact details or photos) may be shown to intended parents.';

/** 给美麒麟的去身份化档案（档案字段名和美麒麟一致） */
export function meqilinProfile(app, full) {
  const s = full?.sections || {};
  const p = s.physical || {};
  const per = s.personal || {};
  const edu = s.education || {};
  const ancestry = [...new Set([...(per.maternal_ancestry || []), ...(per.paternal_ancestry || [])])].filter((x) => x !== "Don't know");
  return Object.fromEntries(Object.entries({
    eyes: p.eyes, hair: p.hair, blood: p.blood && p.blood !== "Don't know" ? p.blood : undefined, ethnicity: ancestry.join(' / ') || (per.race || []).join(' / ') || undefined,
    occupation: per.occupation || app.prescreen_details?.occupation, school: edu.major ? `${edu.major}` : undefined,
    bio: per.message || per.personality || app.prescreen_details?.aboutMe,
    open_id: app.donor_type === 'sperm' ? OPEN_IDENTITY_ZH[s.reproductive?.open_identity] : undefined,
  }).filter(([, v]) => v));
}
