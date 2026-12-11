// 公开网站（英文）：首页、捐卵、捐精、预审向导、FAQ、推荐、联系、关于、隐私、条款。
import { api } from '../api.js';
import { esc, toast, opts } from '../ui.js';
import { currentQuery } from '../router.js';
import { BRAND, EDUCATION, HOW_HEARD, BIRTH_CONTROL, SCHOOL_LEVELS, CONTACT_TOPICS, REFERRAL_BONUS } from '../constants.js';
import { REQUIREMENTS, evaluate, bmiOf } from '../eligibility.js';
import { COUNTRIES, US_STATES } from '../geo.js';

const NAV = [['/egg-donor', 'Egg donors'], ['/sperm-donor', 'Sperm donors'], ['/faq', 'FAQ'], ['/refer', 'Refer a friend'], ['/about', 'About'], ['/contact', 'Contact']];
const mark = `<svg width="34" height="34" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18.5" fill="none" stroke="#c49e64" stroke-width="1.2"/><circle cx="20" cy="20" r="15" fill="none" stroke="#c49e64" stroke-width=".5" opacity=".6"/><text x="20" y="26" text-anchor="middle" font-size="17" fill="#c49e64" font-family="Songti SC, Noto Serif SC, serif">麒</text></svg>`;
export const LOGO = mark;

function frame(path, inner) {
  return `<div class="site">
    <header class="site-top"><div class="in">
      <a href="/" class="logo-txt">${mark}<span><b>MeQilin</b><small>美麒麟 · Donor Program</small></span></a>
      <nav>${NAV.map(([h, l]) => `<a href="${h}" class="${path === h ? 'on' : ''}">${l}</a>`).join('')}<a href="/portal/login">Sign in</a><a href="/apply" class="btn gold sm">Apply</a></nav>
    </div></header>
    <main>${inner}</main>
    <footer class="site-foot"><div class="wrap">
      <div><div class="logo-txt" style="display:flex;gap:10px;align-items:center;color:#fff">${mark}<b style="font-family:var(--latin-serif);font-size:20px">MeQilin 美麒麟</b></div>
        <p style="margin-top:12px;max-width:320px">Connecting generous egg and sperm donors with families who are waiting for their good beginning.</p></div>
      <div><h4>Donate</h4><a href="/egg-donor">Egg donation</a><a href="/sperm-donor">Sperm donation</a><a href="/apply">Apply now</a></div>
      <div><h4>Learn</h4><a href="/faq">FAQ</a><a href="/about">About us</a><a href="/refer">Referral program</a></div>
      <div><h4>Help</h4><a href="/contact">Contact</a><a href="/portal/login">Applicant sign-in</a><a href="/admin/login">Admin sign-in</a></div>
      <div class="legal">© ${new Date().getFullYear()} ${BRAND} · <a href="/privacy" style="display:inline">Privacy</a> · <a href="/terms" style="display:inline">Terms</a> · Compensation is for time and effort, never for eggs or sperm themselves.</div>
    </div></footer>
  </div>`;
}

const band = (title = 'Ready to make a difference?', sub = 'The pre-screen takes about 5 minutes.') =>
  `<section class="band"><div class="wrap"><div class="grow"><h2>${title}</h2><div class="muted">${sub}</div></div><a href="/apply" class="btn lg">Start your application</a></div></section>`;

// ───────── 页面 ─────────
function home() {
  return `
  <section class="hero"><div class="wrap">
    <div><div class="eyebrow">Egg & sperm donation</div>
      <h1>Help someone begin <em>their family</em></h1>
      <p class="lead">Become an egg or sperm donor with a team that treats you like family — clear steps, real support, and generous compensation for your time.</p>
      <div class="row" style="gap:12px;margin-top:26px"><a href="/apply" class="btn gold lg">Apply in 5 minutes</a><a href="/egg-donor" class="btn outline-light lg">How it works</a></div></div>
    <div class="hero-card">
      <div class="row"><div class="big">$8k–35k+</div><div class="small" style="opacity:.75">egg donors,<br>per completed cycle</div></div>
      <div class="row"><div class="big">$3k–20k</div><div class="small" style="opacity:.75">sperm donors,<br>over the program</div></div>
      <div class="row"><div class="big">$${REFERRAL_BONUS}</div><div class="small" style="opacity:.75">for every friend you refer<br>who completes a donation</div></div>
    </div>
  </div></section>
  <section class="sec"><div class="wrap">
    <div class="eyebrow">Why donors choose us</div><h2>Thoughtful from the first hello</h2>
    <p class="intro">We handle the scheduling, paperwork and clinic coordination, so you can focus on your life while doing something extraordinary.</p>
    <div class="cards3">
      <div class="fcard"><h3>A real coordinator</h3><p>One person who knows your name, answers your texts, and walks you through every appointment.</p></div>
      <div class="fcard"><h3>Your privacy, protected</h3><p>Intended parents see an anonymous profile. Your name, contact details and photos stay with our team.</p></div>
      <div class="fcard"><h3>Paid for your time</h3><p>Compensation, travel and expenses are covered and clearly explained before you commit to anything.</p></div>
    </div>
  </div></section>
  <section class="sec alt"><div class="wrap">
    <div class="eyebrow">The process</div><h2>Four simple steps</h2><p class="intro">Most donors go from pre-screen to approved in a few weeks.</p>
    <div class="steps-row">
      <div><h3>Pre-screen</h3><p>Answer a few quick questions and add 3–5 photos.</p></div>
      <div><h3>Full application</h3><p>Tell us about your health, family and interests — it saves as you go.</p></div>
      <div><h3>Screening</h3><p>Medical and genetic screening with a partner clinic, at no cost to you.</p></div>
      <div><h3>Match & donate</h3><p>When a family chooses you, we guide you through every step.</p></div>
    </div>
  </div></section>
  <section class="sec"><div class="wrap cards2">
    <a href="/egg-donor" class="fcard dark"><div class="eyebrow">For women 20–29</div><h3>Become an egg donor</h3><p>About 3–6 weeks from medications to retrieval, with compensation from $8,000 to $35,000+.</p></a>
    <a href="/sperm-donor" class="fcard dark"><div class="eyebrow">For men 20–34</div><h3>Become a sperm donor</h3><p>A few clinic visits scheduled around school or work, earning $3,000 to $20,000 over the program.</p></a>
  </div></section>
  ${band()}`;
}

// 家长在美麒麟"捐献者库"里看到的（和美麒麟 public-donor.js 的 LIBRARY_KEYS 对齐）
const FAMILIES_SEE = {
  egg: ['Age, height, weight and blood type', 'Ethnicity, eye and hair color', 'Education level and the state you live in', 'Fertility test results (AMH, follicle count) from screening', 'Number of previous successful donations', 'A short note you write about yourself'],
  sperm: ['Age, height, weight and blood type', 'Ethnicity, eye and hair color', 'Education level and the state you live in', 'Semen analysis results (motility, count) from screening', 'Whether you\'re open to contact when the child turns 18', 'A short note you write about yourself'],
};
const NEVER_SEE = 'Never your name, contact details, address, school, employer or photos. Photos and more detailed history are shared only at the match stage, and only as far as you agree.';

function donorPage(type) {
  const egg = type === 'egg';
  return `
  <section class="page-hero"><div class="wrap"><div class="eyebrow">${egg ? 'Egg donation' : 'Sperm donation'}</div>
    <h1>${egg ? 'Become an egg donor' : 'Become a sperm donor'}</h1>
    <p>${egg ? 'Give a family the chance to grow — with a coordinator beside you from the first appointment to recovery.' : 'Help a family who needs donor sperm to have a child — a few clinic visits, planned around school or work, with a coordinator who answers your texts.'}</p>
    <div class="row" style="margin-top:20px"><a href="/apply?type=${type}" class="btn gold lg">Apply as ${egg ? 'an egg' : 'a sperm'} donor</a></div></div></section>
  <section class="sec"><div class="wrap cards2">
    <div><div class="eyebrow">Requirements</div><h2>Who can apply</h2><ul class="checks" style="margin-top:16px">${REQUIREMENTS[type].map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      <p class="muted small" style="margin-top:14px">Not sure you qualify? Apply anyway — our team reviews every application personally.</p></div>
    <div class="fcard"><div class="eyebrow">Compensation</div><div class="n">${egg ? '$8,000 – $35,000+' : '$3,000 – $20,000'}</div>
      <p>${egg ? 'Per completed cycle, depending on experience, education and the program. Repeat donors are compensated more. Travel, medication and insurance are always covered.' : 'Over the program, paid in stages — after screening, for each collection visit and on completion — as set out in writing before you start. Screening and tests are always covered.'}</p></div>
  </div></section>
  ${egg ? '' : `<section class="sec alt"><div class="wrap"><div class="eyebrow">How our program works</div><h2>Not a sperm bank — a match with a family</h2>
    <p class="intro">We recruit sperm donors ourselves for families working with MeQilin — single women, two-mom families and couples who need donor sperm, usually with a gestational surrogate. Approved donors join our donor library, where families see an anonymous profile. When a family chooses you, we schedule your collection visits at a licensed partner clinic.</p></div></section>`}
  <section class="sec${egg ? ' alt' : ''}"><div class="wrap"><div class="eyebrow">What to expect</div><h2>Your journey</h2>
    <div class="steps-row" style="margin-top:24px">${(egg ? [
      ['Apply', 'Pre-screen, then the full application and photos.'], ['Screening', 'Medical exam, bloodwork, genetic and psychological screening.'],
      ['Match', 'A family chooses your anonymous profile and you sign agreements with your own attorney.'], ['Donate', 'About 10–12 days of injections, monitoring visits, then a short retrieval.'],
    ] : [
      ['Apply', 'Pre-screen, then the full application and photos.'], ['Screening', 'Semen analysis, medical exam, infectious-disease and genetic testing, and a talk with a counselor.'],
      ['Match', 'Your anonymous profile joins our library. A family chooses you, and you sign a donor agreement.'], ['Donate', 'A few collection visits at a partner clinic, then the follow-up tests the clinic requires before the samples are used.'],
    ]).map(([h, p]) => `<div><h3>${h}</h3><p>${p}</p></div>`).join('')}</div></div></section>
  <section class="sec${egg ? '' : ' alt'}"><div class="wrap cards2">
    <div><div class="eyebrow">Your privacy</div><h2>What families see</h2><ul class="checks" style="margin-top:16px">${FAMILIES_SEE[type].map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>
    <div class="fcard"><div class="eyebrow">What they never see</div><p style="margin-top:10px">${NEVER_SEE}</p></div>
  </div></section>
  ${band()}`;
}

const FAQ = [
  ['How long does the application take?', 'The pre-screen takes about 5 minutes. If we invite you to continue, the full application takes 30–45 minutes and saves as you go.'],
  ['Will intended parents know who I am?', 'No. Families see an anonymous profile with your physical traits, education and interests — never your name, contact details or address.'],
  ['Does donating affect my own fertility?', 'Current research shows no long-term effect on fertility for healthy donors. Your clinic doctor will talk through every risk with you before you consent.'],
  ['How much will I be paid, and when?', 'Egg donors receive $8,000–$35,000+ per completed cycle; sperm donors receive $3,000–$20,000 over the program. Payment schedules are in your agreement before you start.'],
  ['Do I have to pay for anything?', 'Never. Screening, medications, travel and insurance are covered.'],
  ['Can I apply if I have a tattoo, or am on birth control?', 'Yes. Recent tattoos may delay screening a little, and your clinic will tell you if anything about your birth control needs to change.'],
  ['What if I change my mind?', 'You can withdraw at any time before you start medications, no questions asked. Just message your coordinator.'],
  ['Sperm donors: how many visits are there?', 'A few collection visits at a partner clinic once a family has chosen you, scheduled around your school or work. Your coordinator plans the dates with you, plus a follow-up blood test the clinic asks for later.'],
  ['Sperm donors: is this the same as donating to a sperm bank?', 'No. We recruit donors ourselves for families working with MeQilin. Your anonymous profile goes into our donor library, and you donate when a specific family chooses you.'],
  ['Sperm donors: can a child contact me one day?', 'Only if you agree. In your application you tell us whether you\'d be open to contact after a child turns 18, and families see that choice. You can talk it through with your coordinator before deciding.'],
];
const faq = () => `<section class="page-hero"><div class="wrap"><div class="eyebrow">FAQ</div><h1>Questions, answered</h1><p>Can't find what you're looking for? <a href="/contact" style="color:var(--gold)">Send us a message.</a></p></div></section>
  <section class="sec"><div class="wrap faq" style="max-width:820px">${FAQ.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div></section>${band()}`;

const about = () => `<section class="page-hero"><div class="wrap"><div class="eyebrow">About us</div><h1>Small team, big hearts</h1><p>We started ${BRAND} because donors deserve the same care and respect as the families they help.</p></div></section>
  <section class="sec"><div class="wrap prose"><p>Every application is read by a real person. Every donor has one coordinator from start to finish. And every family we work with knows exactly how much the donor's generosity means.</p>
  <h2>How we work with clinics</h2><p>We are the donor program of MeQilin, which coordinates fertility and surrogacy journeys for families. Once you're approved, your anonymous profile joins the MeQilin donor library, where families working with MeQilin can see it. Screening and donations take place at licensed partner clinics that follow FDA and ASRM guidelines.</p>
  <h2>Our promise</h2><p>Clear information before you commit, compensation explained in writing, and the freedom to step away whenever you need to.</p></div></section>${band()}`;

const legal = (title, body) => `<section class="page-hero"><div class="wrap"><h1>${title}</h1></div></section><section class="sec"><div class="wrap prose">${body}</div></section>`;
const privacy = () => legal('Privacy policy', `<p>We collect the information you give us in your application to review your eligibility and, with your permission, to share an anonymous profile with partner clinics and intended parents.</p>
  <h2>What we never share</h2><p>Your name, email, phone number, address and photos are only seen by our team and, once you're matched, the clinic handling your donation.</p>
  <h2>Your rights</h2><p>You can ask us to show, correct or delete your information at any time — California residents have these rights under the CCPA. <a href="/contact">Contact us</a> and we'll respond within 30 days.</p>
  <h2>Text messages</h2><p>If you opt in, we'll text you about your application. Message and data rates may apply. Reply STOP to opt out at any time.</p>`);
const terms = () => legal('Terms of use', `<p>Submitting an application does not guarantee acceptance or a match. Compensation is for your time, effort and inconvenience — never for eggs or sperm themselves.</p>
  <h2>Accuracy</h2><p>You agree to answer health questions honestly and completely. Inaccurate information could put a future child's health at risk.</p>
  <h2>Age</h2><p>You must be at least 18 to apply. Program age ranges are set by our partner clinics.</p>`);

// ───────── 邮箱验证码小组件 ─────────
function emailVerify(purpose, prefix, initial = '') {
  return `<div class="field full" id="${prefix}-ev"><span>Email <span class="req">*</span></span>
    <div class="row"><input class="input" type="email" name="email" value="${esc(initial)}" autocomplete="email" required><button type="button" class="btn ghost" data-send>Send code</button></div>
    <div class="code-row" data-code-row hidden><input class="input" inputmode="numeric" maxlength="6" placeholder="••••••" data-code><button type="button" class="btn" data-verify>Verify</button><span class="small muted" data-dev></span></div>
    <div class="small" data-ev-status></div></div>`;
}
function wireEmailVerify(root, purpose, prefix, state) {
  const box = root.querySelector(`#${prefix}-ev`);
  const email = box.querySelector('[name=email]');
  const status = box.querySelector('[data-ev-status]');
  const show = () => { status.innerHTML = state.verified === email.value.trim().toLowerCase() ? '<span style="color:var(--green-700)">✓ Email verified</span>' : ''; };
  email.addEventListener('input', show);
  box.querySelector('[data-send]').onclick = async () => {
    try {
      const r = await api.post('/email-code', { email: email.value.trim(), purpose });
      box.querySelector('[data-code-row]').hidden = false;
      box.querySelector('[data-dev]').textContent = r.dev_code ? `Test mode — your code is ${r.dev_code}` : 'We sent a 6-digit code to your email.';
      box.querySelector('[data-code]').focus();
    } catch (e) { toast(e.message, true); }
  };
  box.querySelector('[data-verify]').onclick = async () => {
    try {
      await api.post('/email-code/verify', { email: email.value.trim(), purpose, code: box.querySelector('[data-code]').value.trim() });
      state.verified = email.value.trim().toLowerCase();
      box.querySelector('[data-code-row]').hidden = true;
      show();
    } catch (e) { toast(e.message, true); }
  };
  show();
}

// ───────── 推荐 / 联系 ─────────
function refer(view) {
  view.innerHTML = frame('/refer', `<section class="page-hero"><div class="wrap"><div class="eyebrow">Referral program</div><h1>Earn $${REFERRAL_BONUS} for every friend you refer</h1>
    <p>Know someone who'd be a wonderful donor? Share your link. When they complete a donation, you receive $${REFERRAL_BONUS}.</p></div></section>
    <div class="form-shell"><form class="form-card" id="rf"><div class="bd fgrid">
      <label class="field full"><span>Your name <span class="req">*</span></span><input class="input" name="name" required></label>
      ${emailVerify('refer', 'rf')}
      <div class="full"><button class="btn lg">Get my referral link</button></div><div class="full" id="rf-out"></div></div></form></div>`);
  const st = {};
  wireEmailVerify(view, 'refer', 'rf', st);
  view.querySelector('#rf').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/refer', { name: e.target.name.value, email: e.target.email.value });
      view.querySelector('#rf-out').innerHTML = `<div class="notice green">Your code is <b>${esc(r.code)}</b>. Share this link:<br><input class="input" readonly value="${esc(r.link)}" style="margin-top:6px" onclick="this.select()"></div>`;
    } catch (err) { toast(err.message, true); }
  };
}

function contact(view) {
  view.innerHTML = frame('/contact', `<section class="page-hero"><div class="wrap"><div class="eyebrow">Contact</div><h1>We'd love to hear from you</h1><p>We usually reply within 1–2 business days.</p></div></section>
    <div class="form-shell"><form class="form-card" id="cf"><div class="bd fgrid">
      <label class="field"><span>Name <span class="req">*</span></span><input class="input" name="name" required></label>
      <label class="field"><span>Topic</span><select class="input" name="topic">${opts(CONTACT_TOPICS)}</select></label>
      ${emailVerify('contact', 'cf')}
      <label class="field full"><span>Message <span class="req">*</span></span><textarea class="input" name="message" rows="5" required></textarea></label>
      <div class="hp"><input name="website" tabindex="-1" autocomplete="off"></div>
      <div class="full"><button class="btn lg">Send message</button></div></div></form></div>`);
  const st = {};
  wireEmailVerify(view, 'contact', 'cf', st);
  view.querySelector('#cf').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api.post('/contact', { name: f.name.value, email: f.email.value, topic: f.topic.value, message: f.message.value, website: f.website.value });
      f.innerHTML = `<div class="result-card"><div class="seal">✓</div><h2>Thanks — message received</h2><p class="muted">We'll get back to you soon.</p></div>`;
    } catch (err) { toast(err.message, true); }
  };
}

// ───────── 预审向导 ─────────
const KEY = 'mq_apply_v1';
function loadState() {
  try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { return {}; }
}
const saveState = (s) => { const { photos, video, ...rest } = s; sessionStorage.setItem(KEY, JSON.stringify(rest)); };

function refCode() {
  const q = currentQuery().get('ref');
  if (q && /^[A-Za-z0-9]{8}$/.test(q)) {
    localStorage.setItem('mq_ref', JSON.stringify({ code: q.toUpperCase(), at: Date.now() }));
    document.cookie = `mq_ref=${q.toUpperCase()}; Path=/; Max-Age=${30 * 86400}; SameSite=Lax`;
  }
  try {
    const r = JSON.parse(localStorage.getItem('mq_ref'));
    if (r && Date.now() - r.at < 30 * 864e5) return r.code;
  } catch { /* 没有 */ }
  return null;
}

function apply(view) {
  const s = Object.assign({ step: 1, d: { country: 'US', details: { schools: [{}] } }, photos: [], video: null }, loadState());
  s.photos = s.photos || [];
  const t = currentQuery().get('type');
  if (t === 'egg' || t === 'sperm') s.d.donor_type = s.d.donor_type || t;
  const ref = refCode();
  let refName = '';
  if (ref) api.get(`/ref/${ref}`).then((r) => { refName = r.first_name; const el = view.querySelector('#ref-note'); if (el) el.innerHTML = `Referred by <b>${esc(refName)}</b>`; }).catch(() => {});

  const val = (k) => s.d[k] ?? '';
  const yn = (name, v, labels = ['Yes', 'No']) => `<div class="choices">${[[true, labels[0]], [false, labels[1]]].map(([b, l]) => `<label class="choice"><input type="radio" name="${name}" value="${b}"${v === b ? ' checked' : ''}>${l}</label>`).join('')}</div>`;

  function step1() {
    const us = val('country') === 'US';
    return `<div class="fgrid">
      <div class="field full"><span>I'd like to be <span class="req">*</span></span><div class="choices big">
        <label class="choice"><input type="radio" name="donor_type" value="egg"${val('donor_type') === 'egg' ? ' checked' : ''}><b>An egg donor</b><span class="small muted">Women, age 20–29</span></label>
        <label class="choice"><input type="radio" name="donor_type" value="sperm"${val('donor_type') === 'sperm' ? ' checked' : ''}><b>A sperm donor</b><span class="small muted">Men, age 20–34</span></label></div></div>
      <label class="field"><span>First name <span class="req">*</span></span><input class="input" name="first_name" value="${esc(val('first_name'))}" autocomplete="given-name" required></label>
      <label class="field"><span>Last name <span class="req">*</span></span><input class="input" name="last_name" value="${esc(val('last_name'))}" autocomplete="family-name" required></label>
      <label class="field"><span>Date of birth <span class="req">*</span></span><input class="input" type="date" name="date_of_birth" value="${esc(val('date_of_birth'))}" required></label>
      <label class="field"><span>Country <span class="req">*</span></span><select class="input" name="country">${opts(COUNTRIES, val('country'))}</select></label>
      ${us ? `<label class="field"><span>State <span class="req">*</span></span><select class="input" name="state" required>${opts(Object.entries(US_STATES), val('state'), 'Choose…')}</select></label>
        <label class="field"><span>ZIP code <span class="req">*</span></span><input class="input" name="zip" value="${esc(val('zip'))}" inputmode="numeric" autocomplete="postal-code" required></label>`
    : `<label class="field"><span>City <span class="req">*</span></span><input class="input" name="city" value="${esc(val('city'))}" required></label>
        <label class="field"><span>State / province</span><input class="input" name="region" value="${esc(val('region'))}"></label>
        <label class="field"><span>Postal code</span><input class="input" name="postal_code" value="${esc(val('postal_code'))}"></label>`}
      <label class="field"><span>How did you hear about us?</span><select class="input" name="how_heard">${opts(HOW_HEARD, val('how_heard'), 'Choose…')}</select></label>
      <div class="full small muted" id="ref-note">${ref ? `Referral code <b>${esc(ref)}</b>` : ''}</div></div>`;
  }
  function step2() {
    const egg = val('donor_type') === 'egg';
    const ft = s.d.height_in ? Math.floor(s.d.height_in / 12) : '';
    const inch = s.d.height_in ? s.d.height_in % 12 : '';
    const det = s.d.details || {};
    const sch = (det.schools || [{}])[0] || {};
    return `<div class="fgrid">
      <div class="field"><span>Height <span class="req">*</span></span><div class="row"><select class="input" name="ft">${opts([4, 5, 6, 7].map((n) => [n, `${n} ft`]), ft, 'ft')}</select><select class="input" name="in">${opts([...Array(12).keys()].map((n) => [n, `${n} in`]), inch, 'in')}</select></div></div>
      <label class="field"><span>Weight (lb) <span class="req">*</span></span><input class="input" type="number" name="weight_lb" min="70" max="500" value="${esc(val('weight_lb'))}" required></label>
      <div class="field full" id="bmi-line"></div>
      <div class="field"><span>Do you smoke or vape? <span class="req">*</span></span>${yn('smoker', s.d.smoker)}</div>
      ${egg ? `<div class="field"><span>Are your periods regular? <span class="req">*</span></span>${yn('regular_cycles', s.d.regular_cycles)}</div>
        <label class="field"><span>Birth control</span><select class="input" name="birth_control">${opts(BIRTH_CONTROL, val('birth_control') || 'None')}</select></label>` : ''}
      <label class="field"><span>Education <span class="req">*</span></span><select class="input" name="education" required>${opts(EDUCATION, val('education'), 'Choose…')}</select></label>
      <label class="field"><span>School or university</span><input class="input" name="school" value="${esc(sch.name || '')}"></label>
      <label class="field"><span>Degree</span><select class="input" name="school_level">${opts(SCHOOL_LEVELS, sch.level, 'Choose…')}</select></label>
      <label class="field"><span>Occupation</span><input class="input" name="occupation" value="${esc(det.occupation || '')}"></label>
      <div class="field"><span>Have you donated before?</span>${yn('previous_donation', s.d.previous_donation ?? false)}</div>
      <div class="full fgrid" id="prev" ${s.d.previous_donation ? '' : 'hidden'}>
        <label class="field"><span>How many times?</span><input class="input" type="number" min="1" max="20" name="prev_count" value="${esc(det.previousDonation?.count || '')}"></label>
        <label class="field"><span>Most recent year</span><input class="input" name="prev_year" maxlength="4" value="${esc(det.previousDonation?.year || '')}"></label>
        <label class="field full"><span>Agency or clinic</span><input class="input" name="prev_agency" value="${esc(det.previousDonation?.agency || '')}"></label></div>
      <label class="field full"><span>Tell us a little about yourself</span><textarea class="input" name="aboutMe" rows="4" maxlength="1500">${esc(det.aboutMe || '')}</textarea></label></div>`;
  }
  function step3() {
    return `<div class="fgrid">
      <div class="field full"><span>Photos <span class="req">*</span> <span class="hint">3–5 recent photos, including a clear face photo. JPG or PNG, up to 10 MB each.</span></span>
        <div class="photo-grid" id="photos">${s.photos.map((p, i) => `<div class="ph"><img src="${p.url}" alt=""><button type="button" data-rm="${i}">×</button></div>`).join('')}
          ${s.photos.length < 5 ? '<div class="ph add" data-add>+ Add photo</div>' : ''}</div></div>
      <div class="field full"><span>Short video (optional) <span class="hint">Up to 100 MB — say hi and tell us why you'd like to donate.</span></span>
        <div class="row">${s.video ? `<span class="pill">${esc(s.video.name)}</span><button type="button" class="btn ghost sm" data-rmv>Remove</button>` : '<button type="button" class="btn ghost sm" data-addv>Add video</button>'}</div></div>
      ${emailVerify('apply', 'ap', val('email'))}
      <label class="field"><span>Mobile phone <span class="req">*</span></span><input class="input" type="tel" name="phone" value="${esc(val('phone'))}" autocomplete="tel" required></label>
      <div class="field full"><label class="checkline"><input type="checkbox" name="sms_consent"${s.d.sms_consent ? ' checked' : ''}><span>Text me about my application. Message and data rates may apply; reply STOP to opt out.</span></label></div>
      <div class="field full"><label class="checkline"><input type="checkbox" name="terms"${s.d.terms ? ' checked' : ''}><span>I agree to the <a href="/terms" target="_blank">Terms</a> and <a href="/privacy" target="_blank">Privacy policy</a>, and confirm my answers are true.</span></label></div>
      <div class="hp"><input name="website" tabindex="-1" autocomplete="off"></div></div>`;
  }

  function read(form) {
    const f = Object.fromEntries(new FormData(form));
    const b = (k) => (f[k] === 'true' ? true : f[k] === 'false' ? false : undefined);
    if (s.step === 1) Object.assign(s.d, { donor_type: f.donor_type || s.d.donor_type, first_name: f.first_name, last_name: f.last_name, date_of_birth: f.date_of_birth, country: f.country, state: f.state, zip: f.zip, city: f.city, region: f.region, postal_code: f.postal_code, how_heard: f.how_heard || null });
    if (s.step === 2) {
      Object.assign(s.d, { height_in: f.ft ? Number(f.ft) * 12 + Number(f.in || 0) : null, weight_lb: Number(f.weight_lb) || null, smoker: b('smoker'), regular_cycles: b('regular_cycles'), birth_control: f.birth_control, education: f.education, previous_donation: b('previous_donation') ?? false });
      s.d.details = { schools: [{ name: f.school, level: f.school_level }], occupation: f.occupation, aboutMe: f.aboutMe, previousDonation: s.d.previous_donation ? { count: f.prev_count, year: f.prev_year, agency: f.prev_agency } : undefined };
    }
    if (s.step === 3) Object.assign(s.d, { email: f.email, phone: f.phone, sms_consent: Boolean(f.sms_consent), terms: Boolean(f.terms), website: f.website });
    saveState(s);
  }
  function check() {
    const d = s.d;
    if (s.step === 1) {
      if (!d.donor_type) return 'Please choose egg or sperm donation.';
      if (!d.first_name || !d.last_name || !d.date_of_birth) return 'Please fill in your name and date of birth.';
      if (d.country === 'US' && (!d.state || !/^\d{5}/.test(d.zip || ''))) return 'Please add your state and ZIP code.';
      if (d.country !== 'US' && !d.city) return 'Please add your city.';
    }
    if (s.step === 2) {
      if (!d.height_in || !d.weight_lb) return 'Please add your height and weight.';
      if (d.smoker === undefined) return 'Please answer the smoking question.';
      if (d.donor_type === 'egg' && d.regular_cycles === undefined) return 'Please tell us if your periods are regular.';
      if (!d.education) return 'Please choose your education.';
    }
    if (s.step === 3) {
      if (s.photos.length < 3) return 'Please add at least 3 photos.';
      if (s.verified !== String(d.email || '').trim().toLowerCase()) return 'Please verify your email address.';
      if (!d.phone) return 'Please add your phone number.';
      if (!d.terms) return 'Please agree to the terms to continue.';
    }
    return null;
  }

  function render() {
    const steps = ['About you', 'Health basics', 'Photos & contact'];
    view.innerHTML = frame('/apply', `<section class="page-hero"><div class="wrap"><div class="eyebrow">Pre-screen · about 5 minutes</div><h1>Apply to become a donor</h1>
      <p>A few quick questions so we can get to know you. Nothing here is final — our team reviews every application personally.</p></div></section>
      <div class="form-shell"><form class="form-card" id="wf" novalidate><div class="hd"><div class="wiz-steps">${steps.map((l, i) => `<div class="${i + 1 === s.step ? 'on' : i + 1 < s.step ? 'done' : ''}">${i + 1}. ${l}</div>`).join('')}</div></div>
        <div class="bd">${[step1, step2, step3][s.step - 1]()}
          <div class="row" style="margin-top:24px">${s.step > 1 ? '<button type="button" class="btn ghost" data-back>Back</button>' : ''}<span class="grow"></span>
            <button class="btn lg${s.step === 3 ? ' gold' : ''}">${s.step === 3 ? 'Submit application' : 'Continue'}</button></div></div></form></div>`);
    const form = view.querySelector('#wf');
    form.querySelector('[name=country]')?.addEventListener('change', () => { read(form); render(); });
    form.querySelectorAll('[name=donor_type]').forEach((r) => r.addEventListener('change', () => { s.d.donor_type = r.value; saveState(s); }));
    const bmiLine = () => {
      const el = form.querySelector('#bmi-line');
      if (!el) return;
      const f = Object.fromEntries(new FormData(form));
      const h = f.ft ? Number(f.ft) * 12 + Number(f.in || 0) : 0;
      const bmi = bmiOf(Number(f.weight_lb), h);
      el.innerHTML = bmi ? `<span class="small muted">BMI ${bmi}</span>` : '';
    };
    form.addEventListener('input', bmiLine);
    bmiLine();
    form.querySelectorAll('[name=previous_donation]').forEach((r) => r.addEventListener('change', () => { form.querySelector('#prev').hidden = r.value !== 'true'; }));
    form.querySelector('[data-back]')?.addEventListener('click', () => { read(form); s.step--; saveState(s); render(); window.scrollTo(0, 0); });
    if (s.step === 3) {
      wireEmailVerify(view, 'apply', 'ap', s);
      form.querySelector('[data-add]')?.addEventListener('click', () => {
        const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/heic', multiple: true });
        input.onchange = () => {
          read(form);
          for (const f of [...input.files].slice(0, 5 - s.photos.length)) {
            if (f.size > 10 * 1048576) { toast(`${f.name} is larger than 10 MB`, true); continue; }
            s.photos.push({ file: f, url: URL.createObjectURL(f) });
          }
          render();
        };
        input.click();
      });
      form.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { read(form); s.photos.splice(Number(b.dataset.rm), 1); render(); }));
      form.querySelector('[data-addv]')?.addEventListener('click', () => {
        const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'video/*' });
        input.onchange = () => { read(form); const f = input.files[0]; if (f && f.size > 100 * 1048576) toast('The video is larger than 100 MB', true); else if (f) s.video = f; render(); };
        input.click();
      });
      form.querySelector('[data-rmv]')?.addEventListener('click', () => { read(form); s.video = null; render(); });
    }
    form.onsubmit = async (e) => {
      e.preventDefault();
      read(form);
      const problem = check();
      if (problem) return toast(problem, true);
      if (s.step < 3) { s.step++; saveState(s); render(); window.scrollTo(0, 0); return; }
      const fd = new FormData();
      fd.append('data', JSON.stringify({ ...s.d, ref }));
      for (const p of s.photos) fd.append('photos', p.file);
      if (s.video) fd.append('video', s.video);
      const btn = form.querySelector('.btn.gold');
      btn.disabled = true;
      btn.textContent = 'Submitting…';
      try {
        const r = await api.upload('/apply', fd);
        sessionStorage.removeItem(KEY);
        result(view, r);
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
        btn.textContent = 'Submit application';
      }
    };
  }
  render();
}

function result(view, r) {
  view.innerHTML = frame('/apply', `<div class="form-shell"><div class="form-card result-card"><div class="seal">✓</div>
    <div class="eyebrow">Application received</div><h1 style="font-size:34px;font-weight:500">Thank you${r.first_name ? `, ${esc(r.first_name)}` : ''}!</h1>
    <p class="muted" style="max-width:520px;margin:12px auto 0">${r.eligible
    ? "Based on your answers, you look like a great fit for our program. Our team will review your application and email you within 3–5 business days with next steps."
    : "Thank you for your interest. Some of your answers fall outside our partner clinics' usual guidelines, but our team still reviews every application personally — we'll email you either way."}</p>
    <p class="small muted" style="margin-top:14px">We've sent a confirmation to your email.</p>
    <div class="row" style="justify-content:center;margin-top:22px"><a href="/faq" class="btn ghost">Read the FAQ</a><a href="/refer" class="btn">Refer a friend</a></div></div></div>`);
  window.scrollTo(0, 0);
}

const PAGES = { '/': home, '/egg-donor': () => donorPage('egg'), '/sperm-donor': () => donorPage('sperm'), '/faq': faq, '/about': about, '/privacy': privacy, '/terms': terms };

export function render(view, path) {
  refCode();
  if (path === '/apply') return apply(view);
  if (path === '/refer') return refer(view);
  if (path === '/contact') return contact(view);
  const page = PAGES[path];
  view.innerHTML = frame(path, page ? page() : `<div class="form-shell"><div class="form-card result-card"><h2>Page not found</h2><p><a href="/">Go home</a></p></div></div>`);
  document.title = `${BRAND}${path !== '/' ? ` · ${(NAV.find(([h]) => h === path) || [, ''])[1]}` : ''}`;
}
export { frame, evaluate };
