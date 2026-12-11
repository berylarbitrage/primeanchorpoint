// 前后端共用的校验（后端 src/routes/orgs.js、在线演示 demo/api.js、前端表单都用这一份）。

const EMAIL = /^\S+@\S+\.\S+$/;
const clean = (v) => String(v ?? '').trim();

/** 对接机构：诊所必须至少一位联系人；每位联系人要有姓名，电话和邮箱至少一个。返回 { org } 或 { error }。 */
export function normalizeOrg(b = {}) {
  const org = {
    kind: clean(b.kind) || 'clinic', name: clean(b.name), city: clean(b.city) || null, country: clean(b.country) || 'US',
    timezone: clean(b.timezone) || 'America/Los_Angeles', address: clean(b.address) || null, website: clean(b.website) || null,
    notes: clean(b.notes) || null, active: b.active === undefined ? true : Boolean(b.active),
  };
  if (!org.name) return { error: '机构名称必填' };
  const contacts = (Array.isArray(b.contacts) ? b.contacts : [])
    .map((c) => ({ name: clean(c.name), title: clean(c.title), phone: clean(c.phone), email: clean(c.email), wechat: clean(c.wechat), primary: Boolean(c.primary) }))
    .filter((c) => c.name || c.title || c.phone || c.email || c.wechat);
  for (const [i, c] of contacts.entries()) {
    const who = c.name || `第 ${i + 1} 位联系人`;
    if (!c.name) return { error: `第 ${i + 1} 位联系人没填姓名` };
    if (!c.phone && !c.email) return { error: `${who}：电话和邮箱至少填一个` };
    if (c.email && !EMAIL.test(c.email)) return { error: `${who}：邮箱格式不对` };
  }
  if (org.kind === 'clinic' && !contacts.length) return { error: '对接诊所至少要填一位联系人（姓名 + 电话或邮箱）' };
  if (contacts.length && !contacts.some((c) => c.primary)) contacts[0].primary = true;
  return { org: { ...org, contacts } };
}
