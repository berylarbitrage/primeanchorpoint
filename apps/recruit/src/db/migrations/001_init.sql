-- 美麒麟招募网站：捐卵 / 捐精招募。申请人交预审 → 招募团队决定 → 申请人建密码、填完整申请 → 批准进入筛查 → 美麒麟接手建档、匹配。

-- ───────── 账号：团队成员和申请人用同一张表，按角色分 ─────────
CREATE TABLE users (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email             text NOT NULL,
  first_name        text,
  last_name         text,
  role              text NOT NULL DEFAULT 'applicant'
                    CHECK (role IN ('owner','admin','coordinator','viewer','applicant')),
  password_hash     text,                         -- 空 = 还没设密码（等邀请 / 设置链接）
  setup_token       text,                         -- sha256，一次性设置 / 重设密码链接
  setup_expires_at  timestamptz,
  setup_next        text,                         -- 设好密码后去哪
  activated_at      timestamptz,
  active            boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email ON users (lower(email));
CREATE UNIQUE INDEX users_setup_token ON users (setup_token) WHERE setup_token IS NOT NULL;
CREATE UNIQUE INDEX users_one_owner ON users ((role)) WHERE role = 'owner';

CREATE TABLE sessions (
  token      text PRIMARY KEY,
  user_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

-- ───────── 推荐人 ─────────
CREATE TABLE referrers (
  code       text PRIMARY KEY,                    -- 8 位，不含容易看错的字符
  name       text NOT NULL,
  email      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX referrers_email ON referrers (lower(email));

-- ───────── 预审 ─────────
CREATE TABLE applications (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id        text NOT NULL UNIQUE,          -- 对外 / 同步给美麒麟用的 id（不暴露自增号）
  user_id          bigint REFERENCES users(id) ON DELETE SET NULL,
  donor_type       text NOT NULL CHECK (donor_type IN ('egg','sperm')),
  first_name       text NOT NULL,
  last_name        text NOT NULL,
  email            text NOT NULL,
  phone            text NOT NULL,
  sms_consent      boolean NOT NULL DEFAULT false,
  date_of_birth    date NOT NULL,
  country          text NOT NULL DEFAULT 'US',    -- ISO 代码
  state            text,                          -- 美国：州代码
  zip              text,
  region           text,                          -- 美国以外：州 / 省
  city             text,
  postal_code      text,
  education        text NOT NULL,
  how_heard        text,
  height_in        int NOT NULL,
  weight_lb        int NOT NULL,
  bmi              numeric(4,1) NOT NULL,
  smoker           boolean NOT NULL,
  regular_cycles   boolean,                       -- 只有捐卵
  birth_control    text,                          -- 只有捐卵
  previous_donation boolean NOT NULL DEFAULT false,
  prescreen_details jsonb NOT NULL DEFAULT '{}',  -- {schools:[{name,level}], occupation, aboutMe, previousDonation:{...}}
  eligible         boolean NOT NULL,              -- 只是给团队的提示："符合 / 不符合标准"
  fail_reasons     text[] NOT NULL DEFAULT '{}',
  referral_code    text REFERENCES referrers(code),
  status           text NOT NULL DEFAULT 'new'
                   CHECK (status IN ('new','contacted','full_app_pending','full_app_submitted','screening','active','matched','completed','rejected','withdrawn')),
  -- 美麒麟那边的档案
  meqilin_donor_id bigint,
  meqilin_code     text,
  meqilin_status   text,
  meqilin_synced_at timestamptz,
  invited_at       timestamptz,                   -- 最近一次"进入下一步"发链接的时间
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX applications_status ON applications (status);
CREATE INDEX applications_email ON applications (lower(email));

-- ───────── 完整申请 ─────────
CREATE TABLE full_applications (
  application_id     bigint PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
  sections           jsonb NOT NULL DEFAULT '{}',
  completed_sections text[] NOT NULL DEFAULT '{}',
  signed_name        text,
  signed_at          timestamptz,
  attestation        jsonb,                       -- {accepted_at, disclosure_version, disclosure_text}
  submitted_at       timestamptz,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- ───────── 消息（一个申请人一条线） ─────────
CREATE TABLE messages (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id     bigint NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  direction          text NOT NULL CHECK (direction IN ('outbound','inbound')),
  subject            text,
  body               text NOT NULL,
  author_id          bigint REFERENCES users(id) ON DELETE SET NULL,
  email_status       text CHECK (email_status IN ('sent','failed','not_sent')),
  email_error        text,
  read_at            timestamptz,                 -- 来信：团队读了；发出：申请人在门户看到了
  no_reply_needed_at timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_app ON messages (application_id, created_at);

-- ───────── 文件：照片、视频、录音、证件 / 报告、消息附件 ─────────
CREATE TABLE files (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id bigint NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('photo','childhood','video','audio','document','attachment')),
  doc_type       text,                            -- 证件 / 报告的类型：degree、physical……
  message_id     bigint REFERENCES messages(id) ON DELETE CASCADE,
  file_name      text NOT NULL,
  storage_key    text NOT NULL UNIQUE,
  mime           text NOT NULL,
  size_bytes     bigint NOT NULL,
  uploaded_by    bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_app ON files (application_id, kind);

CREATE TABLE notes (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id bigint NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  author_id      bigint REFERENCES users(id) ON DELETE SET NULL,
  body           text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id       bigint REFERENCES users(id) ON DELETE SET NULL,
  action         text NOT NULL,
  application_id bigint REFERENCES applications(id) ON DELETE CASCADE,
  meta           jsonb,
  at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_app ON audit_log (application_id, at);

-- ───────── 邮箱验证码（预审、推荐、联系表单） ─────────
CREATE TABLE email_codes (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email       text NOT NULL,
  purpose     text NOT NULL CHECK (purpose IN ('apply','refer','contact')),
  code_hash   text NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  verified_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_codes_lookup ON email_codes (lower(email), purpose, created_at);

-- 联系表单
CREATE TABLE contacts (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text NOT NULL,
  email      text NOT NULL,
  topic      text NOT NULL,
  message    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 自动提醒（建密码 / 填完申请）
CREATE TABLE reminders (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id bigint NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('register','finish')),
  sent_at        timestamptz NOT NULL DEFAULT now()
);

-- 发过的邮件（时间线里显示；没接 SMTP 时也在这里看）
CREATE TABLE emails (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id bigint REFERENCES applications(id) ON DELETE CASCADE,
  kind           text NOT NULL,
  to_addr        text NOT NULL,
  subject        text NOT NULL,
  body           text NOT NULL,
  mode           text NOT NULL,
  ok             boolean NOT NULL,
  error          text,
  at             timestamptz NOT NULL DEFAULT now()
);

-- 推给美麒麟的发件箱（和业务同一个事务写入，提交后发，失败重试）
CREATE TABLE sync_outbox (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id bigint NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  attempts       int NOT NULL DEFAULT 0,
  last_error     text,
  next_try_at    timestamptz NOT NULL DEFAULT now(),
  sent_at        timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sync_outbox_due ON sync_outbox (next_try_at) WHERE sent_at IS NULL;
