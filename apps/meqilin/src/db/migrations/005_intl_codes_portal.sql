-- 姓名分开、电话带国家区号、WhatsApp、分字段地址、沟通语言；
-- 编号改成 前缀-国家-日期-序号（C-US-20261211-001）；打针凭证（照片 / 视频）；客户门户（邀请链接开通）。

-- ───────── 家庭成员：中文姓 / 名，护照英文 First / Last，WhatsApp，住址，语言 ─────────
ALTER TABLE client_people
  ADD COLUMN cn_last   text,
  ADD COLUMN cn_first  text,
  ADD COLUMN en_first  text,
  ADD COLUMN en_last   text,
  ADD COLUMN whatsapp  text,
  ADD COLUMN address   jsonb,               -- {country, line1, line2, city, state, postal, verified}
  ADD COLUMN language  text;
UPDATE client_people SET
  cn_last  = NULLIF(regexp_replace(name_zh, '(先生|女士|小姐|太太)$', ''), ''),
  en_first = CASE WHEN name_en ~ '\s' THEN regexp_replace(name_en, '\s+\S+$', '') ELSE NULLIF(name_en, '') END,
  en_last  = CASE WHEN name_en ~ '\s' THEN substring(name_en from '(\S+)$') END;

-- ───────── 对接机构：编号、语言、分字段地址（address 文本列保留为整理好的一行，方便显示） ─────────
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_country_check;
ALTER TABLE organizations
  ADD COLUMN code     text,
  ADD COLUMN language text NOT NULL DEFAULT 'en',
  ADD COLUMN addr     jsonb;
UPDATE organizations SET language = 'es' WHERE country = 'MX';
UPDATE organizations SET country = 'XX' WHERE country = 'other';
UPDATE organizations SET addr = jsonb_build_object('country', country, 'line1', COALESCE(split_part(address, ',', 1), ''),
  'line2', '', 'city', COALESCE(city, ''), 'state', '', 'postal', '') WHERE address IS NOT NULL OR city IS NOT NULL;
-- 联系人：姓、名分开（"Dr." 放到称谓），电话、WhatsApp 带区号
UPDATE organizations o SET contacts = COALESCE((
  SELECT jsonb_agg(c || jsonb_build_object(
    'prefix',     COALESCE(substring(c->>'name' from '^(Dr\.?)\s'), ''),
    'first_name', regexp_replace(regexp_replace(c->>'name', '^Dr\.?\s+', ''), '\s+\S+$', ''),
    'last_name',  CASE WHEN regexp_replace(c->>'name', '^Dr\.?\s+', '') ~ '\s' THEN substring(c->>'name' from '(\S+)$') ELSE '' END,
    'whatsapp',   COALESCE(c->>'whatsapp', '')) ORDER BY ord)
  FROM jsonb_array_elements(o.contacts) WITH ORDINALITY AS x(c, ord)), '[]');

-- ───────── 捐献者：国家、语言；身份表姓名分开、WhatsApp、分字段地址 ─────────
ALTER TABLE donors
  ADD COLUMN country  text NOT NULL DEFAULT 'US',
  ADD COLUMN language text NOT NULL DEFAULT 'en';
ALTER TABLE donor_identities
  ADD COLUMN first_name text,
  ADD COLUMN last_name  text,
  ADD COLUMN whatsapp   text,
  ADD COLUMN addr       jsonb;
UPDATE donor_identities SET
  first_name = CASE WHEN legal_name ~ '\s' THEN regexp_replace(legal_name, '\s+\S+$', '') ELSE legal_name END,
  last_name  = CASE WHEN legal_name ~ '\s' THEN substring(legal_name from '(\S+)$') ELSE NULL END;

-- ───────── 编号：前缀-国家-日期（北京时间）-当天第几个 ─────────
-- 前缀：K 客户、C 案例、D 捐献者、Y 捐献周期、CL 诊所、OR 其他机构。序号按"前缀 + 日期"每天从 001 开始。
CREATE TABLE code_counters (
  prefix text NOT NULL,
  day    text NOT NULL,                       -- YYYYMMDD
  last   int  NOT NULL,
  PRIMARY KEY (prefix, day)
);

CREATE FUNCTION mq_cc(c text) RETURNS text LANGUAGE sql IMMUTABLE AS
  $$ SELECT CASE WHEN c IS NULL OR c = '' THEN 'XX' WHEN upper(c) = 'OTHER' THEN 'XX' ELSE upper(c) END $$;

UPDATE clients x SET code = r.code FROM (
  SELECT id, 'K-'||mq_cc(country)||'-'||to_char(created_at AT TIME ZONE 'Asia/Shanghai','YYYYMMDD')||'-'||
         lpad(row_number() OVER (PARTITION BY to_char(created_at AT TIME ZONE 'Asia/Shanghai','YYYYMMDD') ORDER BY id)::text, 3, '0') AS code
  FROM clients) r WHERE r.id = x.id;
UPDATE cases x SET code = r.code FROM (
  SELECT c.id, 'C-'||mq_cc(COALESCE(c.settings->>'country', o.country, 'US'))||'-'||to_char(c.opened_at AT TIME ZONE 'Asia/Shanghai','YYYYMMDD')||'-'||
         lpad(row_number() OVER (PARTITION BY to_char(c.opened_at AT TIME ZONE 'Asia/Shanghai','YYYYMMDD') ORDER BY c.id)::text, 3, '0') AS code
  FROM cases c LEFT JOIN organizations o ON o.id = c.clinic_id) r WHERE r.id = x.id;
UPDATE donors x SET code = r.code FROM (
  SELECT id, 'D-'||mq_cc(country)||'-'||to_char(created_at AT TIME ZONE 'Asia/Shanghai','YYYYMMDD')||'-'||
         lpad(row_number() OVER (PARTITION BY to_char(created_at AT TIME ZONE 'Asia/Shanghai','YYYYMMDD') ORDER BY id)::text, 3, '0') AS code
  FROM donors) r WHERE r.id = x.id;
UPDATE donor_cycles x SET code = r.code FROM (
  SELECT y.id, 'Y-'||mq_cc(d.country)||'-'||to_char(y.opened_at AT TIME ZONE 'Asia/Shanghai','YYYYMMDD')||'-'||
         lpad(row_number() OVER (PARTITION BY to_char(y.opened_at AT TIME ZONE 'Asia/Shanghai','YYYYMMDD') ORDER BY y.id)::text, 3, '0') AS code
  FROM donor_cycles y JOIN donors d ON d.id = y.donor_id) r WHERE r.id = x.id;
UPDATE organizations x SET code = r.code FROM (
  SELECT id, CASE WHEN kind = 'clinic' THEN 'CL' ELSE 'OR' END||'-'||mq_cc(country)||'-'||to_char(created_at AT TIME ZONE 'Asia/Shanghai','YYYYMMDD')||'-'||
         lpad(row_number() OVER (PARTITION BY kind = 'clinic', to_char(created_at AT TIME ZONE 'Asia/Shanghai','YYYYMMDD') ORDER BY id)::text, 3, '0') AS code
  FROM organizations) r WHERE r.id = x.id;
ALTER TABLE organizations ADD CONSTRAINT organizations_code_key UNIQUE (code);

INSERT INTO code_counters(prefix, day, last)
SELECT split_part(code, '-', 1), split_part(code, '-', 3), max(split_part(code, '-', 4)::int)
FROM (SELECT code FROM clients UNION ALL SELECT code FROM cases UNION ALL SELECT code FROM donors
      UNION ALL SELECT code FROM donor_cycles UNION ALL SELECT code FROM organizations WHERE code IS NOT NULL) c
GROUP BY 1, 2;
DROP FUNCTION mq_cc(text);

-- ───────── 打针凭证：客户或客服上传的照片 / 视频挂在那一针上 ─────────
ALTER TABLE documents ADD COLUMN dose_id bigint REFERENCES med_doses(id) ON DELETE SET NULL;
CREATE INDEX documents_dose_idx ON documents(dose_id);

-- ───────── 客户门户：员工建好客户档案后，给某位家庭成员发邀请链接，客户自己设密码开通 ─────────
CREATE TABLE client_accounts (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  person_id        bigint NOT NULL UNIQUE REFERENCES client_people(id) ON DELETE CASCADE,
  login            text UNIQUE,              -- 开通时填：邮箱或手机号
  password_hash    text,
  invite_token     text UNIQUE,              -- 存的是 sha256，链接里是原文
  invite_expires_at timestamptz,
  invited_by       bigint REFERENCES users(id),
  invited_at       timestamptz,
  activated_at     timestamptz,
  last_login_at    timestamptz,
  active           boolean NOT NULL DEFAULT true
);
CREATE TABLE client_sessions (
  token       text PRIMARY KEY,
  account_id  bigint NOT NULL REFERENCES client_accounts(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE documents ADD COLUMN client_account_id bigint REFERENCES client_accounts(id);
ALTER TABLE med_doses ADD COLUMN done_by_client bigint REFERENCES client_accounts(id);
