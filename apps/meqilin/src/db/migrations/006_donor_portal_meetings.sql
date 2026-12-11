-- 006：多语言、捐献者门户、给客户看的进展、视频通话（Zoom 录像 + 文字记录）

-- ───────── 多语言：languages 里第一个是主要语言，language 保留为主要语言（模板、提醒用） ─────────
ALTER TABLE clients        ADD COLUMN languages text[] NOT NULL DEFAULT '{}';
ALTER TABLE client_people  ADD COLUMN languages text[] NOT NULL DEFAULT '{}';
ALTER TABLE donors         ADD COLUMN languages text[] NOT NULL DEFAULT '{}';
ALTER TABLE organizations  ADD COLUMN languages text[] NOT NULL DEFAULT '{}';
UPDATE clients       SET languages = ARRAY[language] WHERE language IS NOT NULL;
UPDATE client_people SET languages = ARRAY[language] WHERE language IS NOT NULL;
UPDATE donors        SET languages = ARRAY[language] WHERE language IS NOT NULL;
UPDATE organizations SET languages = ARRAY[language] WHERE language IS NOT NULL;
-- 诊所联系人（contacts jsonb）每人加 languages
UPDATE organizations SET contacts = (
  SELECT COALESCE(jsonb_agg(c || jsonb_build_object('languages',
           CASE WHEN COALESCE(c->>'language','') = '' THEN '[]'::jsonb ELSE jsonb_build_array(c->>'language') END)), '[]'::jsonb)
  FROM jsonb_array_elements(contacts) c);

-- ───────── 捐献者门户：和客户门户共用账号表、会话、邀请链接；一个账号对应一位家庭成员或一位捐献者 ─────────
ALTER TABLE client_accounts ALTER COLUMN person_id DROP NOT NULL;
ALTER TABLE client_accounts ADD COLUMN donor_id bigint UNIQUE REFERENCES donors(id) ON DELETE CASCADE;
ALTER TABLE client_accounts ADD CONSTRAINT client_accounts_one_owner CHECK (num_nonnulls(person_id, donor_id) = 1);

-- ───────── 给客户看的进展：捐献者那边的进展、诊所来的文件，客服选了"同步给客户"才出现在客户门户 ─────────
CREATE TABLE client_updates (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id        bigint NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  source         text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff','donor','clinic')),
  donor_id       bigint REFERENCES donors(id),
  donor_cycle_id bigint REFERENCES donor_cycles(id),
  text           text NOT NULL,
  document_id    bigint REFERENCES documents(id) ON DELETE SET NULL,   -- 客户能打开的文件（选了"附上文件"才有）
  notified       text[] NOT NULL DEFAULT '{}',                          -- 发了邮件通知的地址
  created_by     bigint REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX client_updates_case_idx ON client_updates(case_id, created_at DESC);
-- 捐献者那边的文件同步给了哪个客户案例
ALTER TABLE documents ADD COLUMN shared_case_id bigint REFERENCES cases(id);
CREATE INDEX documents_shared_case_idx ON documents(shared_case_id);

-- ───────── 视频通话：Zoom 开会、云录像、自动转文字，文字记录存进沟通记录和文件 ─────────
CREATE TABLE meetings (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id        bigint REFERENCES cases(id),
  donor_id       bigint REFERENCES donors(id),
  donor_cycle_id bigint REFERENCES donor_cycles(id),
  topic          text NOT NULL,
  with_whom      text NOT NULL DEFAULT 'client' CHECK (with_whom IN ('client','donor','clinic','other')),
  starts_at      timestamptz NOT NULL,
  duration_min   int NOT NULL DEFAULT 30,
  timezone       text NOT NULL DEFAULT 'Asia/Shanghai',
  provider       text NOT NULL DEFAULT 'manual' CHECK (provider IN ('zoom','manual')),
  zoom_id        text,                       -- Zoom 会议号
  join_url       text,                       -- 发给对方的链接
  start_url      text,                       -- 主持人开会链接（只给员工）
  passcode       text,
  status         text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','recorded','transcribed','cancelled')),
  recording_url  text,                       -- Zoom 云录像的观看链接
  transcript     text,                       -- 讲话转成的文字（带说话人和时间）
  chat           text,                       -- 会议里的聊天消息
  summary        text,                       -- 中文摘要（配了 AI 才有）
  transcript_doc_id bigint REFERENCES documents(id) ON DELETE SET NULL,
  created_by     bigint REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(case_id, donor_id, donor_cycle_id) = 1)
);
CREATE INDEX meetings_zoom_idx ON meetings(zoom_id);
CREATE INDEX meetings_case_idx ON meetings(case_id);
CREATE INDEX meetings_donor_idx ON meetings(donor_id);

-- ───────── 邮件也可以直接发给捐献者本人 / 客户家庭成员（不经过诊所） ─────────
ALTER TABLE clinic_messages ALTER COLUMN org_id DROP NOT NULL;
ALTER TABLE clinic_messages ADD COLUMN to_kind text NOT NULL DEFAULT 'org' CHECK (to_kind IN ('org','donor','client'));

-- 沟通记录多一个渠道：门户（同步给客户 / 捐献者在门户里看到）
ALTER TABLE communications DROP CONSTRAINT communications_channel_check;
ALTER TABLE communications ADD CONSTRAINT communications_channel_check CHECK (channel IN ('wechat','whatsapp','email','phone','meeting','sms','portal'));
