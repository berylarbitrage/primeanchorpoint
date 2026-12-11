// 预审标准。没人会被自动拒绝：eligible 只是给团队的提示（"符合 / 不符合标准"），服务端每次重新算。
export const RULES = {
  egg: { minAge: 20, maxAge: 29, minBmi: 18, maxBmi: 25, maxBmiInclusive: true, nonSmoker: true, regularCycles: true, minHeightIn: null },
  sperm: { minAge: 20, maxAge: 34, minBmi: null, maxBmi: 27, maxBmiInclusive: false, nonSmoker: true, regularCycles: false, minHeightIn: 68 },
};
export const MIN_EDUCATION = ['Currently in college', "Bachelor's", 'Graduate', 'Doctorate (PhD)'];

export const FAIL_LABELS = {
  age_too_young: 'Below the minimum age', age_too_old: 'Above the maximum age', bmi: 'BMI outside the program range',
  height: 'Below the minimum height', smoker: 'Uses nicotine products', irregular_cycles: 'Irregular menstrual cycles', education: 'Education requirement not met',
};
export const FAIL_ZH = {
  age_too_young: '年龄偏小', age_too_old: '年龄偏大', bmi: 'BMI 不在范围内', height: '身高不够', smoker: '吸烟 / 电子烟', irregular_cycles: '月经不规律', education: '学历不够',
};

export const bmiOf = (lb, inches) => (lb && inches ? Math.round((703 * lb / (inches * inches)) * 10) / 10 : null);
export function ageOn(dob, at = new Date()) {
  const d = new Date(`${String(dob).slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  let a = at.getUTCFullYear() - d.getUTCFullYear();
  const m = at.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && at.getUTCDate() < d.getUTCDate())) a--;
  return a;
}

/** 返回 { eligible, reasons, age, bmi } */
export function evaluate(a, at = new Date()) {
  const r = RULES[a.donor_type] || RULES.egg;
  const reasons = [];
  const age = ageOn(a.date_of_birth, at);
  const bmi = bmiOf(Number(a.weight_lb), Number(a.height_in));
  if (age !== null && age < r.minAge) reasons.push('age_too_young');
  if (age !== null && age > r.maxAge) reasons.push('age_too_old');
  if (bmi !== null && ((r.minBmi !== null && bmi < r.minBmi) || (r.maxBmiInclusive ? bmi > r.maxBmi : bmi >= r.maxBmi))) reasons.push('bmi');
  if (r.minHeightIn && Number(a.height_in) < r.minHeightIn) reasons.push('height');
  if (r.nonSmoker && a.smoker) reasons.push('smoker');
  if (r.regularCycles && a.regular_cycles === false) reasons.push('irregular_cycles');
  if (!MIN_EDUCATION.includes(a.education)) reasons.push('education');
  return { eligible: reasons.length === 0, reasons, age, bmi };
}

/** 网站上的"要求"清单 */
export const REQUIREMENTS = {
  egg: ['Age 20–29', 'BMI 18–25', 'Non-smoker (including vaping and nicotine products)', 'Regular menstrual cycles', 'Currently enrolled in college, or a college graduate', 'Able to commit to about 3–6 weeks of screening appointments and medication'],
  sperm: ['Age 20–34', 'Height 5\'8" or taller', 'BMI under 27', 'In college or a college graduate', 'Non-smoker', 'Healthy, with no serious hereditary conditions in the family'],
};
