-- MeQilin 内部门户 · 初始表结构
-- 一个数据库，两个门户（ivf / donor）。说明见 docs/ARCHITECTURE.md 第 3 节。

-- ───────────────────────── 员工与机构 ─────────────────────────

CREATE TABLE users (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username      text NOT NULL UNIQUE,
  display_name  text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin','cs','ip_coord','donor_coord','finance','readonly')),
  portals       text[] NOT NULL DEFAULT '{ivf,donor}',
  password_hash text NOT NULL,
  totp_secret   text,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token       text PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE organizations (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind       text NOT NULL CHECK (kind IN ('clinic','law','sperm_bank','egg_bank','hospital','insurance','surrogacy_agency','other')),
  name       text NOT NULL,
  city       text,
  country    text NOT NULL DEFAULT 'US' CHECK (country IN ('US','MX','CN','other')),
  timezone   text NOT NULL DEFAULT 'America/Los_Angeles',
  contacts   jsonb NOT NULL DEFAULT '[]',   -- [{name, role, phone, email}]
  notes      text
);

-- ───────────────────────── 流程模板 ─────────────────────────

CREATE TABLE workflow_templates (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key         text NOT NULL,                 -- freeze / own_egg_surrogacy / donor_egg_surrogacy / donor_onboarding / egg_cycle / sperm_cycle
  version     int  NOT NULL,
  name        text NOT NULL,
  portal      text NOT NULL CHECK (portal IN ('ivf','donor')),
  subject     text NOT NULL CHECK (subject IN ('case','donor','donor_cycle')),
  definition  jsonb NOT NULL,                -- {stages:[...], settings:[...], steps:[...]}
  active      boolean NOT NULL DEFAULT true, -- 新建案例用 active 的最新版本
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (key, version)
);

-- ───────────────────────── 客户侧 (ivf) ─────────────────────────

CREATE SEQUENCE client_code_seq START 120;
CREATE SEQUENCE case_code_seq START 120;

CREATE TABLE clients (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE,          -- K0120（客户），对外沟通用案例编号
  name_zh     text NOT NULL,                 -- 准父母（单人或两人）
  name_en     text,
  country     text,
  language    text NOT NULL DEFAULT 'zh',
  wechat      text,
  phone       text,
  email       text,
  source      text,                          -- 网站 / 社媒 / 转介 / 合作机构
  owner_id    bigint REFERENCES users(id),   -- 负责人
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cases (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code          text NOT NULL UNIQUE,        -- C0123
  client_id     bigint NOT NULL REFERENCES clients(id),
  case_type     text NOT NULL CHECK (case_type IN ('freeze','own_egg_surrogacy','donor_egg_surrogacy')),
  template_id   bigint NOT NULL REFERENCES workflow_templates(id),
  settings      jsonb NOT NULL DEFAULT '{}', -- {sperm_source:'partner'|'donor', country:'US'|'MX'}
  status        text NOT NULL DEFAULT 'Lead'
                CHECK (status IN ('Lead','Client','Matched','Pregnant','Delivered','Baby Home','Closed','On Hold','Withdrawn')),
  status_before_hold text,
  current_stage text,
  clinic_id     bigint REFERENCES organizations(id),
  owner_id      bigint REFERENCES users(id),
  key_dates     jsonb NOT NULL DEFAULT '{}', -- {retrieval:'2026-12-16', transfer:..., due_date:...}
  opened_at     timestamptz NOT NULL DEFAULT now(),
  closed_at     timestamptz
);
CREATE INDEX cases_client_idx ON cases(client_id);
CREATE INDEX cases_status_idx ON cases(status);

CREATE TABLE surrogates (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code         text NOT NULL UNIQUE,         -- S012（不招募，资料来自合作方）
  source_org_id bigint REFERENCES organizations(id),
  profile      jsonb NOT NULL DEFAULT '{}',  -- 年龄、州、既往分娩、BMI……
  notes        text
);

CREATE TABLE case_surrogate_matches (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id      bigint NOT NULL REFERENCES cases(id),
  surrogate_id bigint NOT NULL REFERENCES surrogates(id),
  status       text NOT NULL DEFAULT 'Proposed' CHECK (status IN ('Proposed','Matched','Cancelled')),
  matched_on   date,
  cancelled_reason text
);

CREATE TABLE embryo_batches (            -- 每次取卵（自己或捐卵）的结果
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id        bigint NOT NULL REFERENCES cases(id),
  donor_cycle_id bigint,                 -- 捐卵来源（FK 在下面补）
  retrieved_on   date,
  eggs_retrieved int, eggs_mature int, embryos_day5 int,
  pgt_normal     int, frozen int, remaining int,
  notes          text
);

CREATE TABLE transfer_attempts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id      bigint NOT NULL REFERENCES cases(id),
  attempt_no   int NOT NULL,
  batch_id     bigint REFERENCES embryo_batches(id),
  embryos_used int,
  transfer_on  date,
  beta_result  text CHECK (beta_result IN ('pending','positive','negative')),
  UNIQUE (case_id, attempt_no)
);

CREATE TABLE sperm_purchases (           -- 从外部精子库采购（这些捐献者不在 donor 门户建档）
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id      bigint NOT NULL REFERENCES cases(id),
  bank_org_id  bigint REFERENCES organizations(id),
  bank_donor_no text NOT NULL,
  vials        int NOT NULL,
  price_cents  bigint,
  ship_to_org_id bigint REFERENCES organizations(id)
);

-- ───────────────────────── 捐献者侧 (donor) ─────────────────────────

CREATE SEQUENCE donor_code_seq START 50;
CREATE SEQUENCE cycle_code_seq START 200;

CREATE TABLE donors (                     -- 去身份化：IP 团队只能看这张
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code         text NOT NULL UNIQUE,      -- D045
  kind         text NOT NULL CHECK (kind IN ('egg','sperm')),
  status       text NOT NULL DEFAULT 'Lead'
               CHECK (status IN ('Lead','Qualified','Aspirant','Candidate','Active Donor','Disqualified','Paused','Retired')),
  listed       boolean NOT NULL DEFAULT false,   -- 是否在目录上架
  profile      jsonb NOT NULL DEFAULT '{}',      -- 年龄、身高、血型、学历、族裔、AMH / 精液分析……
  proven       boolean NOT NULL DEFAULT false,
  cycles_done  int NOT NULL DEFAULT 0,
  region       text,
  fee_cents    bigint,
  owner_id     bigint REFERENCES users(id),
  funnel_stage text NOT NULL DEFAULT 'lead'
               CHECK (funnel_stage IN ('lead','prescreen','application','interview','aspirant','candidate')),
  disqualify_reason text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE donor_identities (           -- 真实身份：只有捐献者团队和管理员能查
  donor_id    bigint PRIMARY KEY REFERENCES donors(id) ON DELETE CASCADE,
  legal_name  text NOT NULL,
  dob         date,
  phone       text,
  email       text,
  address     text,
  id_verified boolean NOT NULL DEFAULT false
);

CREATE TABLE donor_cycles (               -- 一次匹配 = 一个周期
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code          text NOT NULL UNIQUE,     -- Y0201
  donor_id      bigint NOT NULL REFERENCES donors(id),
  kind          text NOT NULL CHECK (kind IN ('egg','sperm')),
  template_id   bigint NOT NULL REFERENCES workflow_templates(id),
  match_target  text NOT NULL CHECK (match_target IN ('ip','bank','stock')),  -- 客户 / 蛋库 / 捐精入库
  case_id       bigint REFERENCES cases(id),            -- 匹配 IP 时关联客户案例
  bank_org_id   bigint REFERENCES organizations(id),    -- 匹配蛋库时
  settings      jsonb NOT NULL DEFAULT '{}',            -- {first_time:true, travel:'international'}
  status        text NOT NULL DEFAULT 'Proposed'
                CHECK (status IN ('Proposed','Matched','Cleared','In Cycle','Retrieved','Closed','Cancelled',
                                  'Collecting','Quarantine','Released')),       -- 后 3 个给捐精周期
  clinic_id     bigint REFERENCES organizations(id),
  key_dates     jsonb NOT NULL DEFAULT '{}',
  cancelled_reason text,
  opened_at     timestamptz NOT NULL DEFAULT now(),
  closed_at     timestamptz,
  CHECK (match_target <> 'ip' OR case_id IS NOT NULL)
);
CREATE INDEX donor_cycles_case_idx ON donor_cycles(case_id);
ALTER TABLE embryo_batches ADD FOREIGN KEY (donor_cycle_id) REFERENCES donor_cycles(id);

CREATE TABLE sperm_lots (                 -- 精子库存（只有捐精用）
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  donor_cycle_id bigint NOT NULL REFERENCES donor_cycles(id),
  collected_on   date NOT NULL,
  vials          int NOT NULL CHECK (vials >= 0),
  status         text NOT NULL DEFAULT 'quarantine' CHECK (status IN ('quarantine','released','allocated','used','discarded')),
  released_on    date
);

CREATE TABLE sperm_allocations (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lot_id        bigint NOT NULL REFERENCES sperm_lots(id),
  case_id       bigint REFERENCES cases(id),
  external_note text,
  vials         int NOT NULL CHECK (vials > 0),
  ship_to_org_id bigint REFERENCES organizations(id),
  allocated_on  date NOT NULL DEFAULT current_date
);

-- ───────────────────────── 流程步骤 ─────────────────────────
-- 一张表、三种归属：案例 / 捐献者建档 / 捐献周期，CHECK 保证恰好一个。

CREATE TABLE steps (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id        bigint REFERENCES cases(id) ON DELETE CASCADE,
  donor_id       bigint REFERENCES donors(id) ON DELETE CASCADE,
  donor_cycle_id bigint REFERENCES donor_cycles(id) ON DELETE CASCADE,
  step_key       text NOT NULL,             -- 模板里的 key
  seq            int  NOT NULL,             -- 显示顺序（对应 SOP 步骤号）
  stage          text NOT NULL,
  name           text NOT NULL,
  def            jsonb NOT NULL,            -- 生成时从模板复制的快照：docs / gate / sets / shared / role
  status         text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','done','na')),
  assignee_id    bigint REFERENCES users(id),
  due_at         timestamptz,
  done_at        timestamptz,
  done_by        bigint REFERENCES users(id),
  na_reason      text,
  gate_override  text,                      -- 管理员强制放行的理由
  mirror_of      bigint REFERENCES steps(id), -- 镜像步骤：指向另一边的主步骤
  attempt_no     int,                       -- 移植循环：第几次
  note           text,
  CHECK (num_nonnulls(case_id, donor_id, donor_cycle_id) = 1),
  CHECK (status <> 'na' OR na_reason IS NOT NULL)
);
CREATE INDEX steps_case_idx  ON steps(case_id);
CREATE INDEX steps_cycle_idx ON steps(donor_cycle_id);
CREATE INDEX steps_donor_idx ON steps(donor_id);
CREATE INDEX steps_due_idx   ON steps(due_at) WHERE status = 'todo';

-- ───────────────────────── 文件、沟通、关卡 ─────────────────────────

CREATE TABLE documents (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id        bigint REFERENCES cases(id),
  client_id      bigint REFERENCES clients(id),
  donor_id       bigint REFERENCES donors(id),
  donor_cycle_id bigint REFERENCES donor_cycles(id),
  step_id        bigint REFERENCES steps(id),
  category       text NOT NULL,             -- 见 src/domain/categories.js
  label          text NOT NULL,             -- 对应必传文件的名字，如 "AMH"
  file_name      text NOT NULL,             -- 统一命名：C0123_准父母检查_AMH_2026-12-10.pdf
  original_name  text NOT NULL,
  storage_key    text NOT NULL,
  mime           text,
  size_bytes     bigint,
  sha256         text,
  sensitive      boolean NOT NULL DEFAULT false,
  summary_zh     text,                      -- 英文原件的中文摘要
  expires_on     date,                      -- 心理评估 1 年等
  status         text NOT NULL DEFAULT 'filed' CHECK (status IN ('filed','unfiled')),
  uploaded_by    bigint REFERENCES users(id),
  uploaded_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(case_id, client_id, donor_id, donor_cycle_id) >= 1)
);
CREATE INDEX documents_case_idx  ON documents(case_id);
CREATE INDEX documents_step_idx  ON documents(step_id);
CREATE INDEX documents_cycle_idx ON documents(donor_cycle_id);

CREATE TABLE document_access_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id bigint NOT NULL REFERENCES documents(id),
  user_id     bigint NOT NULL REFERENCES users(id),
  action      text NOT NULL CHECK (action IN ('view','download')),
  at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE communications (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id        bigint REFERENCES cases(id),
  donor_id       bigint REFERENCES donors(id),
  donor_cycle_id bigint REFERENCES donor_cycles(id),
  step_id        bigint REFERENCES steps(id),
  channel        text NOT NULL CHECK (channel IN ('wechat','whatsapp','email','phone','meeting','sms')),
  counterparty   text NOT NULL CHECK (counterparty IN ('client','clinic','lawyer','surrogate_side','donor','bank','other')),
  summary_zh     text NOT NULL,
  needs_followup boolean NOT NULL DEFAULT false,
  followup_on    date,
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  created_by     bigint REFERENCES users(id),
  CHECK (num_nonnulls(case_id, donor_id, donor_cycle_id) >= 1)
);

CREATE TABLE clearances (                 -- 医疗 / 心理 / 法律 / 背景调查
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind           text NOT NULL CHECK (kind IN ('medical','psych','legal','background')),
  case_id        bigint REFERENCES cases(id),            -- 代母的 clearance 挂在案例上
  surrogate_id   bigint REFERENCES surrogates(id),
  donor_cycle_id bigint REFERENCES donor_cycles(id),
  result         text NOT NULL CHECK (result IN ('pending','cleared','failed')),
  decided_on     date,
  valid_until    date,
  document_id    bigint REFERENCES documents(id)
);

-- ───────────────────────── 钱 ─────────────────────────

CREATE TABLE payments (                   -- 应收 / 应付计划 + 实际到账
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id        bigint REFERENCES cases(id),
  donor_cycle_id bigint REFERENCES donor_cycles(id),
  direction      text NOT NULL CHECK (direction IN ('in','out')),  -- in=客户付给我们/信托；out=付给捐献者、代母
  item           text NOT NULL CHECK (item IN ('service','egg_donation','surrogacy','monthly','reimbursement','compensation','other')),
  installment_no int,
  label          text NOT NULL,             -- "捐卵第 2 期"
  amount_cents   bigint NOT NULL CHECK (amount_cents >= 0),
  currency       text NOT NULL DEFAULT 'USD',
  due_on         date,
  paid_on        date,
  step_id        bigint REFERENCES steps(id),
  document_id    bigint REFERENCES documents(id)
);

CREATE TABLE trust_entries (              -- 每个 IP 案例一本信托账；余额由视图计算
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id      bigint NOT NULL REFERENCES cases(id),
  entry_on     date NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('deposit','disbursement')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  memo         text NOT NULL,
  payment_id   bigint REFERENCES payments(id)
);

CREATE VIEW trust_balances AS
SELECT c.id AS case_id, c.code,
       COALESCE(SUM(CASE WHEN t.kind='deposit' THEN t.amount_cents ELSE -t.amount_cents END),0) AS balance_cents
FROM cases c LEFT JOIN trust_entries t ON t.case_id = c.id
GROUP BY c.id, c.code;

-- ───────────────────────── 日程、行程 ─────────────────────────

CREATE TABLE appointments (               -- B 超、取卵、移植、验孕、产检、电话会议
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id        bigint REFERENCES cases(id),
  donor_cycle_id bigint REFERENCES donor_cycles(id),
  step_id        bigint REFERENCES steps(id),
  kind           text NOT NULL,             -- ultrasound / retrieval / transfer / beta / ob / call / injection
  title          text NOT NULL,
  starts_at      timestamptz NOT NULL,
  timezone       text NOT NULL DEFAULT 'America/Los_Angeles',
  org_id         bigint REFERENCES organizations(id),
  key_day        boolean NOT NULL DEFAULT false,   -- 取卵、移植等关键日加粗
  notes          text
);

CREATE TABLE travel (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id        bigint REFERENCES cases(id),
  donor_cycle_id bigint REFERENCES donor_cycles(id),
  traveler       text NOT NULL,             -- 准父母 / 捐献者 / 代母
  kind           text NOT NULL CHECK (kind IN ('flight','hotel','transfer')),
  depart_on      date NOT NULL,
  return_on      date,
  confirmation   text,
  cost_cents     bigint
);

-- 日历：大部分日程从别的表推出来，不另存一份
CREATE VIEW calendar_events AS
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
LEFT JOIN donors d ON d.id = dc.donor_id;

-- ───────────────────────── 每日打卡、日志 ─────────────────────────

CREATE TABLE daily_closeouts (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users(id),
  work_date   date NOT NULL,               -- 北京时间日期
  summary     jsonb NOT NULL,              -- {uploaded:[...], missing:[...], tomorrow:[...]}
  closed_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, work_date)
);

CREATE TABLE audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    bigint REFERENCES users(id),
  action     text NOT NULL,                -- create / update / complete_step / gate_override / ...
  entity     text NOT NULL,
  entity_id  bigint,
  detail     jsonb,
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity_idx ON audit_log(entity, entity_id);
