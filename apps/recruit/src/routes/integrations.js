// 美麒麟 → 招募网站：捐献者状态变了（面试通过、可匹配、匹配上、淘汰……），招募网站的申请状态跟着走。
//   POST /api/integrations/meqilin/donors
//   body：{ recruit_application_id, meqilin_code, meqilin_status, funnel_stage, listed, recruit_status, at }
// 不再推回美麒麟（fromMeqilin），避免来回推。
import { Router } from 'express';
import { one, tx } from '../db/index.js';
import { verify, fromMeqilinTarget } from '../domain/sync.js';
import { audit, setStatus } from '../domain/applications.js';

export const router = Router();

router.post('/integrations/meqilin/donors', async (req, res) => {
  if (!verify(req)) return res.status(401).json({ error: 'bad or expired signature' });
  const list = Array.isArray(req.body?.donors) ? req.body.donors : [req.body || {}];
  const results = [];
  for (const d of list.slice(0, 500)) {
    const out = await tx(async (q) => {
      let a = await one('SELECT * FROM applications WHERE public_id=$1', [String(d.recruit_application_id || '')], q);
      if (!a) return { recruit_application_id: d.recruit_application_id || null, error: 'unknown application' };
      await one(`UPDATE applications SET meqilin_code=COALESCE($2, meqilin_code), meqilin_status=COALESCE($3, meqilin_status), meqilin_synced_at=now()
        WHERE id=$1 RETURNING id`, [a.id, d.meqilin_code ? String(d.meqilin_code).slice(0, 40) : null, d.meqilin_status ? String(d.meqilin_status).slice(0, 40) : null], q);
      const to = fromMeqilinTarget(a.status, d.recruit_status);
      if (to) a = await setStatus(q, a, to, null, { reason: `美麒麟：${d.meqilin_status || ''}`, fromMeqilin: true });
      else await audit(q, null, 'meqilin_update', a.id, { meqilin_status: d.meqilin_status, ignored: d.recruit_status || null });
      return { recruit_application_id: a.public_id, status: a.status, changed: Boolean(to) };
    });
    results.push(out);
  }
  res.json({ results });
});
