-- 家庭和成员：一个客户（K0125）是一个家庭，下面每个人一份个人资料。
-- 精子 / 卵子检查、知情同意书、用药、诊所邮件可以落到具体某个人；机构协议、付款、代孕仍然是全家的。
-- 打针微信提醒按人发。

CREATE TABLE client_people (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id      bigint NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  sort           int  NOT NULL DEFAULT 1,
  sex            text CHECK (sex IN ('F','M')),     -- 决定"准妈妈检查""准爸爸检查"这类步骤落到谁身上
  name_zh        text NOT NULL,                     -- 称呼，如 郑女士
  name_en        text,                              -- 诊所用的英文名
  birth_date     date,
  wechat         text,
  phone          text,
  email          text,
  remind         boolean NOT NULL DEFAULT false,    -- 同意接收打针微信提醒
  remind_lead_min int NOT NULL DEFAULT 60 CHECK (remind_lead_min BETWEEN 0 AND 720),
  wecom_external_userid text,                       -- 企业微信外部联系人 id；有它才能由系统自动发
  notes          text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX client_people_client_idx ON client_people(client_id);

-- 已有客户：按 "&" 拆成成员，称呼带"女士 / 小姐"记女、"先生"记男；原来的联系方式给第一个人
INSERT INTO client_people(client_id, sort, sex, name_zh, wechat, phone, email)
SELECT c.id, p.n, CASE WHEN p.part ~ '(女士|小姐)' THEN 'F' WHEN p.part ~ '先生' THEN 'M' END, p.part,
       CASE WHEN p.n = 1 THEN c.wechat END, CASE WHEN p.n = 1 THEN c.phone END, CASE WHEN p.n = 1 THEN c.email END
FROM clients c
CROSS JOIN LATERAL (SELECT btrim(x) AS part, n::int AS n FROM regexp_split_to_table(c.name_zh, '\s*&\s*') WITH ORDINALITY AS t(x, n)) p
WHERE btrim(p.part) <> '';

ALTER TABLE steps            ADD COLUMN person_id bigint REFERENCES client_people(id);
ALTER TABLE documents        ADD COLUMN person_id bigint REFERENCES client_people(id);
ALTER TABLE clinic_messages  ADD COLUMN person_id bigint REFERENCES client_people(id);
ALTER TABLE instruction_parses ADD COLUMN person_id bigint REFERENCES client_people(id);
ALTER TABLE med_doses        ADD COLUMN person_id bigint REFERENCES client_people(id);
CREATE INDEX med_doses_person_idx ON med_doses(person_id);

-- 已有步骤：准妈妈检查、促排、取卵归女方，准爸爸检查、精子到位归男方
UPDATE steps s SET person_id = (
  SELECT p.id FROM client_people p JOIN cases c ON c.client_id = p.client_id
  WHERE c.id = s.case_id AND p.sex = CASE WHEN s.step_key IN ('mom_tests','stim_schedule','monitoring','retrieval') THEN 'F' ELSE 'M' END
  ORDER BY p.sort LIMIT 1)
WHERE s.case_id IS NOT NULL AND s.step_key IN ('mom_tests','stim_schedule','monitoring','retrieval','dad_tests','sperm_ready');
UPDATE documents d SET person_id = s.person_id FROM steps s WHERE s.id = d.step_id AND s.person_id IS NOT NULL;
-- 已有的用药：客户案例默认归女方（没有女方就第一个人）
UPDATE med_doses m SET person_id = (
  SELECT p.id FROM client_people p JOIN cases c ON c.client_id = p.client_id WHERE c.id = m.case_id ORDER BY (p.sex = 'F') DESC, p.sort LIMIT 1)
WHERE m.case_id IS NOT NULL;
UPDATE instruction_parses i SET person_id = (
  SELECT p.id FROM client_people p JOIN cases c ON c.client_id = p.client_id WHERE c.id = i.case_id ORDER BY (p.sex = 'F') DESC, p.sort LIMIT 1)
WHERE i.case_id IS NOT NULL;

-- 打针微信提醒：一针一条，按 starts_at 减提前量算发送时间
CREATE TABLE wechat_reminders (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dose_id     bigint NOT NULL REFERENCES med_doses(id) ON DELETE CASCADE,
  person_id   bigint NOT NULL REFERENCES client_people(id) ON DELETE CASCADE,
  send_at     timestamptz NOT NULL,
  text        text NOT NULL,
  channel     text NOT NULL DEFAULT 'manual' CHECK (channel IN ('manual','wecom')),
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','cancelled')),
  sent_at     timestamptz,
  sent_by     bigint REFERENCES users(id),
  provider_id text,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dose_id, person_id)
);
CREATE INDEX wechat_reminders_due_idx ON wechat_reminders(send_at) WHERE status = 'pending';
