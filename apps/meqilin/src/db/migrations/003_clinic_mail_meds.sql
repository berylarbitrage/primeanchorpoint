-- 诊所对接：客户 / 捐献者 ↔ 诊所一一对应；系统内给诊所发邮件、收回信；
-- 诊所发来的用药说明经 AI 解析成"打针日历"。

-- 新权限：给诊所发邮件。原来的国内客服、协调员默认开通
UPDATE users SET permissions = array_append(permissions, 'mail.send') WHERE role IN ('cs','ip_coord','donor_coord') AND NOT 'mail.send' = ANY(permissions) AND 'step.work' = ANY(permissions);

-- 捐献者的对接诊所（体检、取卵在哪家做）。客户案例已有 cases.clinic_id。
ALTER TABLE donors ADD COLUMN clinic_id bigint REFERENCES organizations(id);

-- ───────── 诊所邮件 ─────────
-- 一封邮件一行。出站邮件的 reply-to 带 ref_token（care+<token>@…），对方回信按它自动挂回同一个案例 / 捐献者。
CREATE TABLE clinic_messages (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         bigint NOT NULL REFERENCES organizations(id),
  case_id        bigint REFERENCES cases(id),
  donor_id       bigint REFERENCES donors(id),
  donor_cycle_id bigint REFERENCES donor_cycles(id),
  thread_id      bigint REFERENCES clinic_messages(id),       -- 回信指向首封；首封为空
  direction      text NOT NULL CHECK (direction IN ('out','in')),
  kind           text NOT NULL DEFAULT 'other' CHECK (kind IN ('progress','request_docs','send_docs','other','reply')),
  ref_token      text UNIQUE,
  from_addr      text,
  to_addrs       text[] NOT NULL DEFAULT '{}',
  cc_addrs       text[] NOT NULL DEFAULT '{}',
  subject        text NOT NULL,
  body           text NOT NULL,
  requested      jsonb NOT NULL DEFAULT '[]',                 -- 要的文件 [{step_id, label, cat}]
  status         text NOT NULL CHECK (status IN ('sent','outbox','failed','received')),
  error          text,
  provider_id    text,
  created_by     bigint REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(case_id, donor_id, donor_cycle_id) = 1)
);
CREATE INDEX clinic_messages_case_idx ON clinic_messages(case_id);
CREATE INDEX clinic_messages_donor_idx ON clinic_messages(donor_id);
CREATE INDEX clinic_messages_cycle_idx ON clinic_messages(donor_cycle_id);
CREATE INDEX clinic_messages_org_idx ON clinic_messages(org_id);

-- 邮件附件 = 系统里的文件。发出去的是已有文件；收进来的先进"待归档"，再由人选择归到哪个模块。
CREATE TABLE clinic_message_files (
  message_id  bigint NOT NULL REFERENCES clinic_messages(id) ON DELETE CASCADE,
  document_id bigint NOT NULL REFERENCES documents(id),
  PRIMARY KEY (message_id, document_id)
);
ALTER TABLE documents ADD COLUMN source_message_id bigint REFERENCES clinic_messages(id);

-- ───────── 用药说明 → 打针日历 ─────────
-- 一次解析一行：AI（或规则）读出来的草稿，人核对后导入。保留原始结果方便回看。
CREATE TABLE instruction_parses (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id        bigint REFERENCES cases(id),
  donor_id       bigint REFERENCES donors(id),
  donor_cycle_id bigint REFERENCES donor_cycles(id),
  document_id    bigint REFERENCES documents(id),
  message_id     bigint REFERENCES clinic_messages(id),
  engine         text NOT NULL,                 -- claude / rules
  model          text,
  timezone       text NOT NULL,                 -- 说明里的时间按哪个时区理解（诊所时区）
  result         jsonb NOT NULL,                -- {summary_zh, items:[...], warnings:[...]}
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','imported','discarded')),
  created_by     bigint REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(case_id, donor_id, donor_cycle_id) = 1)
);

-- 打针日历的每一针 / 每一次服药 / 每一个就诊
CREATE TABLE med_doses (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id        bigint REFERENCES cases(id),
  donor_id       bigint REFERENCES donors(id),
  donor_cycle_id bigint REFERENCES donor_cycles(id),
  parse_id       bigint REFERENCES instruction_parses(id) ON DELETE SET NULL,
  kind           text NOT NULL CHECK (kind IN ('injection','oral','patch','appointment','other')),
  drug           text NOT NULL,
  dose           text,
  route          text,
  on_date        date NOT NULL,                 -- 当地日期
  at_time        time,                          -- 当地时间；空 = 当天任意时间
  timezone       text NOT NULL,
  starts_at      timestamptz NOT NULL,          -- 换算好的绝对时间（排序、日历用）
  notes          text,
  status         text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','missed')),
  done_at        timestamptz,
  done_by        bigint REFERENCES users(id),
  created_by     bigint REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(case_id, donor_id, donor_cycle_id) = 1)
);
CREATE INDEX med_doses_time_idx ON med_doses(starts_at);

-- 日历视图加上打针（color = 'med'）
CREATE OR REPLACE VIEW calendar_events AS
SELECT 'appt-'||a.id AS id, a.starts_at AS at, a.timezone,
       CASE WHEN a.case_id IS NOT NULL THEN 'client' ELSE 'donor' END AS color,
       COALESCE(c.code, dc_d.code) AS ref, a.title, a.key_day,
       a.case_id, a.donor_cycle_id, a.step_id
FROM appointments a
LEFT JOIN cases c ON c.id = a.case_id
LEFT JOIN donor_cycles dc ON dc.id = a.donor_cycle_id
LEFT JOIN donors dc_d ON dc_d.id = dc.donor_id
UNION ALL
SELECT 'pay-'||p.id, p.due_on::timestamptz, 'Asia/Shanghai', 'payment',
       COALESCE(c.code, d.code), p.label, false, p.case_id, p.donor_cycle_id, p.step_id
FROM payments p
LEFT JOIN cases c ON c.id = p.case_id
LEFT JOIN donor_cycles dc ON dc.id = p.donor_cycle_id
LEFT JOIN donors d ON d.id = dc.donor_id
WHERE p.paid_on IS NULL AND p.due_on IS NOT NULL
UNION ALL
SELECT 'doc-'||doc.id, doc.expires_on::timestamptz, 'Asia/Shanghai', 'deadline',
       COALESCE(c.code, d.code), doc.label||'到期', false, doc.case_id, doc.donor_cycle_id, doc.step_id
FROM documents doc
LEFT JOIN cases c ON c.id = doc.case_id
LEFT JOIN donors d ON d.id = doc.donor_id
WHERE doc.expires_on IS NOT NULL
UNION ALL
SELECT 'trip-'||t.id, t.depart_on::timestamptz, 'Asia/Shanghai', 'travel',
       COALESCE(c.code, d.code), t.traveler||'出行', false, t.case_id, t.donor_cycle_id, NULL
FROM travel t
LEFT JOIN cases c ON c.id = t.case_id
LEFT JOIN donor_cycles dc ON dc.id = t.donor_cycle_id
LEFT JOIN donors d ON d.id = dc.donor_id
UNION ALL
SELECT 'med-'||m.id, m.starts_at, m.timezone, 'med',
       COALESCE(c.code, d.code, yd.code), m.drug||COALESCE(' '||m.dose, ''), m.kind = 'appointment',
       m.case_id, m.donor_cycle_id, NULL
FROM med_doses m
LEFT JOIN cases c ON c.id = m.case_id
LEFT JOIN donors d ON d.id = m.donor_id
LEFT JOIN donor_cycles y ON y.id = m.donor_cycle_id
LEFT JOIN donors yd ON yd.id = y.donor_id;
