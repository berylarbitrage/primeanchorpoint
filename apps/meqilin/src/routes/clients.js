// 全部客户：一个客户 = 一个家庭，下面是家庭成员（各自的称呼、联系方式、打针提醒设置）。
// 联系方式要有"看客户联系方式"权限，没有时显示 ***。
import { Router } from 'express';
import { one, many, tx, query } from '../db/index.js';
import { can, requirePerm } from '../auth.js';
import { audit } from '../domain/audit.js';
import { syncPersonReminders } from '../domain/wechat.js';
import { normalizePerson as checkPerson, PERSON_CONTACT } from '../../public/js/validate.js';
import { createInvite, INVITE_DAYS } from './portal.js';
import { validateAddress } from '../domain/address.js';
import { sendNotice } from '../domain/mail.js';

export const router = Router();

const CONTACT = ['wechat', 'phone', 'whatsapp', 'email'];
export const maskContact = (row) => Object.fromEntries(CONTACT.filter((k) => k in row).map((k) => [k, row[k] ? '***' : row[k]]));
const maskPeople = (people) => people.map((p) => ({ ...p, ...maskContact(p), address: p.address ? { masked: true } : null, wecom_external_userid: p.wecom_external_userid ? '***' : null }));

export const PEOPLE_SQL = `COALESCE((SELECT json_agg(json_build_object('id', p.id, 'sort', p.sort, 'sex', p.sex, 'name_zh', p.name_zh, 'name_en', p.name_en,
  'cn_last', p.cn_last, 'cn_first', p.cn_first, 'en_first', p.en_first, 'en_last', p.en_last, 'language', p.language, 'whatsapp', p.whatsapp, 'address', p.address,
  'birth_date', p.birth_date, 'wechat', p.wechat, 'phone', p.phone, 'email', p.email, 'remind', p.remind, 'remind_lead_min', p.remind_lead_min,
  'wecom_external_userid', p.wecom_external_userid, 'notes', p.notes,
  'portal', (SELECT json_build_object('invited_at', a.invited_at, 'activated_at', a.activated_at, 'last_login_at', a.last_login_at, 'expires', a.invite_expires_at, 'active', a.active)
             FROM client_accounts a WHERE a.person_id=p.id)) ORDER BY p.sort, p.id) FROM client_people p WHERE p.client_id=cl.id), '[]')`;

/** 看不到联系方式的人：家庭成员里的联系方式也遮住 */
export const viewPeople = (user, people) => (can(user, 'client.contact') ? people : maskPeople(people));

router.get('/clients', async (req, res) => {
  const { q } = req.query;
  const rows = await many(
    `SELECT cl.id, cl.code, cl.name_zh, cl.name_en, cl.country, cl.language, cl.source, cl.notes, cl.created_at,
            u.display_name AS owner, ${PEOPLE_SQL} AS people,
            COALESCE((SELECT json_agg(json_build_object('id', c.id, 'code', c.code, 'case_type', c.case_type, 'status', c.status, 'clinic', o.name) ORDER BY c.code)
                      FROM cases c LEFT JOIN organizations o ON o.id=c.clinic_id WHERE c.client_id=cl.id), '[]') AS cases,
            (SELECT max(m.occurred_at) FROM communications m JOIN cases c ON c.id=m.case_id WHERE c.client_id=cl.id) AS last_contact
     FROM clients cl LEFT JOIN users u ON u.id=cl.owner_id
     WHERE ($1::text IS NULL OR cl.code ILIKE '%'||$1||'%' OR cl.name_zh ILIKE '%'||$1||'%' OR cl.name_en ILIKE '%'||$1||'%'
            OR EXISTS (SELECT 1 FROM client_people p WHERE p.client_id=cl.id AND (p.name_zh ILIKE '%'||$1||'%' OR p.name_en ILIKE '%'||$1||'%'
              OR (COALESCE(p.cn_last,'')||COALESCE(p.cn_first,'')) ILIKE '%'||$1||'%' OR ($2 AND p.wechat ILIKE '%'||$1||'%')
              OR $2 AND regexp_replace(COALESCE(p.phone,'')||' '||COALESCE(p.whatsapp,''), '\D', '', 'g') LIKE '%'||NULLIF(regexp_replace($1, '\D', '', 'g'),'')||'%'))
            OR EXISTS (SELECT 1 FROM cases c WHERE c.client_id=cl.id AND c.code ILIKE '%'||$1||'%'))
     ORDER BY cl.code DESC`, [q || null, can(req.user, 'client.contact')]);
  rows.forEach((r) => { r.people = viewPeople(req.user, r.people); });
  res.json(rows);
});

const FAMILY = ['name_zh', 'name_en', 'country', 'language', 'source', 'notes'];
void PERSON_CONTACT;
/** 校验一个成员；返回 { person, error }。canContact=false 时联系方式字段不收（防止 *** 写回去） */
export const normalizePerson = (b, canContact = true, countryHint = '') => checkPerson(b, { canContact, countryHint });

router.patch('/clients/:id', requirePerm('client.edit'), async (req, res) => {
  const b = req.body || {};
  const id = Number(req.params.id);
  if ('name_zh' in b && !String(b.name_zh).trim()) return res.status(400).json({ error: '家庭名称不能为空' });
  const fields = FAMILY.filter((k) => k in b);
  const canContact = can(req.user, 'client.contact');
  // people：[{id?, ...}] 整组提交；没出现的旧成员不删（有步骤和文件挂着），删除走单独的接口
  const people = [];
  for (const p of b.people || []) {
    const { person, error } = normalizePerson(p, canContact, b.country || '');
    if (error) return res.status(400).json({ error });
    if (!p.id && !person.name_zh) return res.status(400).json({ error: '新成员要填称呼' });
    people.push({ id: Number(p.id) || null, ...person });
  }
  const row = await tx(async (q) => {
    const cl = await one('SELECT id, code FROM clients WHERE id=$1', [id], q);
    if (!cl) return null;
    if (fields.length) {
      await query(`UPDATE clients SET ${fields.map((k, i) => `${k}=$${i + 2}`).join(', ')} WHERE id=$1`,
        [id, ...fields.map((k) => String(b[k] ?? '').trim() || null)], q);
    }
    const touched = [];
    for (const [i, p] of people.entries()) {
      const cols = Object.keys(p).filter((k) => k !== 'id');
      if ('address' in p) p.address = p.address ? JSON.stringify(p.address) : null;
      if (p.id) {
        const own = await one('SELECT id FROM client_people WHERE id=$1 AND client_id=$2', [p.id, id], q);
        if (!own) throw Object.assign(new Error('成员不属于这个家庭'), { status: 400 });
        if (cols.length) await query(`UPDATE client_people SET sort=$2, ${cols.map((k, j) => `${k}=$${j + 3}`).join(', ')} WHERE id=$1`, [p.id, i + 1, ...cols.map((k) => p[k])], q);
        touched.push(p.id);
      } else {
        const r = await one(`INSERT INTO client_people(client_id, sort, ${cols.join(', ')}) VALUES ($1, $2, ${cols.map((_, j) => `$${j + 3}`).join(', ')}) RETURNING id`,
          [id, i + 1, ...cols.map((k) => p[k])], q);
        touched.push(r.id);
      }
    }
    for (const pid of touched) await syncPersonReminders(q, pid);
    await audit(q, req.user.id, 'update', 'clients', id, { fields, people: people.map((p) => p.name_zh || p.id) });
    return cl;
  }).catch((e) => { if (e.status) return { error: e.message, status: e.status }; throw e; });
  if (!row) return res.status(404).json({ error: '客户不存在' });
  if (row.error) return res.status(row.status).json({ error: row.error });
  res.json(row);
});

// 删一个家庭成员：只有还没有步骤、文件、用药挂在他名下时才能删
router.delete('/people/:id', requirePerm('client.edit'), async (req, res) => {
  const id = Number(req.params.id);
  const used = await one(`SELECT (SELECT count(*) FROM steps WHERE person_id=$1) + (SELECT count(*) FROM documents WHERE person_id=$1)
    + (SELECT count(*) FROM med_doses WHERE person_id=$1) AS n`, [id]);
  if (Number(used.n)) return res.status(409).json({ error: '这个人名下已经有步骤、文件或用药，不能删。可以改名字或联系方式' });
  await query('DELETE FROM client_people WHERE id=$1', [id]);
  await audit(null, req.user.id, 'delete', 'client_people', id, {});
  res.json({ ok: true });
});

// 打针日历里直接开关某个人的微信提醒、改提前多久（客服日常操作，不需要改客户资料的权限）
router.patch('/people/:id/reminder', requirePerm('step.work'), async (req, res) => {
  const id = Number(req.params.id);
  const lead = req.body?.remind_lead_min;
  if (lead != null && !(Number.isInteger(Number(lead)) && Number(lead) >= 0 && Number(lead) <= 720)) return res.status(400).json({ error: '提前时间要在 0–720 分钟之间' });
  const row = await tx(async (q) => {
    const p = await one(`UPDATE client_people SET remind=COALESCE($2, remind), remind_lead_min=COALESCE($3, remind_lead_min) WHERE id=$1
      RETURNING id, remind, remind_lead_min`, [id, typeof req.body?.remind === 'boolean' ? req.body.remind : null, lead == null ? null : Number(lead)], q);
    if (p) await syncPersonReminders(q, id);
    return p;
  });
  if (!row) return res.status(404).json({ error: '成员不存在' });
  await audit(null, req.user.id, 'update', 'client_people', id, { remind: row.remind, remind_lead_min: row.remind_lead_min });
  res.json(row);
});

void many;

// ───────── 客户门户：员工给成员发邀请链接 ─────────
// 客户不能自己注册。建好档案后由客服生成链接发给客户（微信 / 邮件），客户点开设密码才开通。已开通的人再生成 = 重设密码。
// body.email = true：直接把链接发到这个人登记的邮箱（中文客户发中文，其他语言发英文）
router.post('/people/:id/invite', requirePerm('client.edit'), async (req, res) => {
  const id = Number(req.params.id);
  const p = await one('SELECT id, name_zh, name_en, cn_last, cn_first, email, language FROM client_people WHERE id=$1', [id]);
  if (!p) return res.status(404).json({ error: '成员不存在' });
  if (req.body?.email && !p.email) return res.status(400).json({ error: '这个人没有登记邮箱，请先补上，或复制链接用微信发' });
  const inv = await tx((q) => createInvite(q, id, req.user, `${req.protocol}://${req.get('host')}`));
  const text = inviteText(p, inv);
  let emailed = null;
  if (req.body?.email) emailed = { to: p.email, ...(await sendNotice({ to: p.email, subject: text.subject, text: text.body })) };
  await audit(null, req.user.id, inv.reset ? 'portal_reset_link' : 'portal_invite', 'client_people', id, { expires_at: inv.expires_at, emailed: emailed?.to || null });
  res.json({ url: inv.url, expires_at: inv.expires_at, reset: inv.reset, days: INVITE_DAYS, message: text.wechat, emailed });
});

/** 邀请 / 重设密码的文字：微信一段、邮件一封 */
function inviteText(p, inv) {
  const zh = !p.language || ['zh', 'yue'].includes(p.language);
  const name = zh ? (p.name_zh || `${p.cn_last || ''}${p.cn_first || ''}`) : (p.name_en || p.name_zh);
  const until = new Date(inv.expires_at).toLocaleDateString(zh ? 'zh-CN' : 'en-US', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric' });
  if (zh) {
    const what = inv.reset ? '重新设置您的客户门户密码' : '开通您的美麒麟客户门户（查看进度、打针日历、上传打针照片和文件）';
    const body = `${name}您好：\n\n请点下面的链接${what}：\n${inv.url}\n\n链接 ${INVITE_DAYS} 天内有效（到 ${until}），只能用一次。如果不是您本人申请，请忽略并联系我们。\n\n美麒麟客服`;
    return { subject: inv.reset ? '美麒麟客户门户：重设密码' : '美麒麟客户门户：开通邀请', body, wechat: `${name}您好，请点链接${what}：${inv.url}（${INVITE_DAYS} 天内有效，只能用一次）` };
  }
  const what = inv.reset ? 'reset your MeQilin client portal password' : 'set up your MeQilin client portal (progress, injection calendar, photo / video uploads)';
  const body = `Hi ${name},\n\nPlease use the link below to ${what}:\n${inv.url}\n\nThe link works once and expires in ${INVITE_DAYS} days (${until}). If you did not expect this, please ignore it and let us know.\n\nMeQilin Care Team`;
  return { subject: inv.reset ? 'MeQilin client portal: reset your password' : 'MeQilin client portal: your invitation', body, wechat: `Hi ${name}, please use this link to ${what}: ${inv.url} (valid ${INVITE_DAYS} days, one use)` };
}

// 停用 / 恢复门户：停用后马上退出所有设备
router.patch('/people/:id/portal', requirePerm('client.edit'), async (req, res) => {
  const active = Boolean(req.body?.active);
  const a = await one('UPDATE client_accounts SET active=$2 WHERE person_id=$1 RETURNING id', [Number(req.params.id), active]);
  if (!a) return res.status(404).json({ error: '还没发过邀请' });
  if (!active) await query('DELETE FROM client_sessions WHERE account_id=$1', [a.id]);
  await audit(null, req.user.id, active ? 'portal_enable' : 'portal_disable', 'client_people', Number(req.params.id), {});
  res.json({ ok: true });
});

// 地址验证：任何员工都能用（填表时点"验证地址"）
router.post('/address/validate', async (req, res) => {
  res.json(await validateAddress(req.body || {}));
});
