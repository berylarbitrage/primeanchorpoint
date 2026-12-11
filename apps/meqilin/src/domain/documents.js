// 文件归档：统一命名、存储适配、敏感文件留痕。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { one, query } from '../db/index.js';
import { ALL_CATEGORIES } from '../../public/js/categories.js';
import { audit } from './audit.js';
import { beijingDate } from './time.js';

// 证件、病历、心理报告、背景调查默认敏感
const SENSITIVE = new Set(['identity', 'ip_tests', 'verification', 'medical', 'psych']);

/** 存储适配。本地存磁盘；线上换成 R2 / S3（同样的 put / get 接口）。 */
export const storage = {
  dir: path.join(config.dataDir, 'files'),
  async put(key, buf) {
    const p = path.join(this.dir, key);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, buf);
  },
  /** 大文件（录像）：从临时文件挪过去，不整个读进内存 */
  async putFile(key, src) {
    const p = path.join(this.dir, key);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    try { fs.renameSync(src, p); } catch { fs.copyFileSync(src, p); fs.rmSync(src, { force: true }); }
  },
  stream(key) { return fs.createReadStream(path.join(this.dir, key)); },
};

const clean = (s) => String(s).replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 40);

/** C0123_准父母检查_AMH_2026-12-10.pdf；落到家庭某个人的：C0125_准父母检查_传染病-郑女士_2026-12-10.pdf */
export function standardName({ code, category, label, original, person }) {
  const ext = path.extname(original || '').toLowerCase() || '.pdf';
  return `${code}_${ALL_CATEGORIES[category] || '待归档'}_${clean(label)}${person ? `-${clean(person)}` : ''}_${beijingDate()}${ext}`;
}

/** 步骤落到的家庭成员（只有家庭有两个人以上时才在文件名里写人名） */
export async function stepPerson(q, step) {
  if (!step?.person_id) return null;
  const p = await one(`SELECT p.id, p.name_zh, (SELECT count(*)::int FROM client_people x WHERE x.client_id=p.client_id) AS n
                       FROM client_people p WHERE p.id=$1`, [step.person_id], q);
  return p && { id: p.id, name: p.n > 1 ? p.name_zh : null };
}

/**
 * 保存一个上传的文件。owner: { case_id | donor_id | donor_cycle_id, step_id? }
 * category 为空时进"待归档"。
 */
export async function saveDocument(q, user, { owner, code, category, label, file, summary, expiresOn, person = null }) {
  const filed = Boolean(category && ALL_CATEGORIES[category]);
  const name = standardName({ code, category: filed ? category : null, label, original: file.originalname, person: person?.name });
  // file.buffer（一般上传）或 file.path（录像这类大文件，multer 存在临时目录）
  const sha = file.path ? await fileSha(file.path) : crypto.createHash('sha256').update(file.buffer).digest('hex');
  const key = `${code}/${Date.now()}-${sha.slice(0, 8)}${path.extname(file.originalname || '')}`;
  if (file.path) await storage.putFile(key, file.path); else await storage.put(key, file.buffer);
  const doc = await one(
    `INSERT INTO documents(case_id, donor_id, donor_cycle_id, step_id, category, label, file_name, original_name,
       storage_key, mime, size_bytes, sha256, sensitive, summary_zh, expires_on, status, uploaded_by, person_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [owner.case_id || null, owner.donor_id || null, owner.donor_cycle_id || null, owner.step_id || null,
      filed ? category : 'unfiled', label, name, file.originalname, key, file.mimetype, file.size, sha,
      SENSITIVE.has(category), summary || null, expiresOn || null, filed ? 'filed' : 'unfiled', user.id, person?.id || null],
    q,
  );
  await audit(q, user.id, 'upload', 'documents', doc.id, { file_name: name, step_id: owner.step_id });
  return doc;
}

const fileSha = (p) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(p).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

export async function logAccess(docId, userId, action) {
  await query('INSERT INTO document_access_log(document_id, user_id, action) VALUES ($1,$2,$3)', [docId, userId, action]);
}
