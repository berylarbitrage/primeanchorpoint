-- 客户端（ivf.meiqilin.com 首页）：想了解服务的人自己填信息、约会议；已签约客户在客户门户里也能约会议。
-- 员工在 IVF 门户"咨询"里看、联系、转成客户（建客户 + 案例，状态"线索"）、在案例上排会议。
CREATE TABLE inquiries (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ref           text NOT NULL UNIQUE,              -- 给对方看的编号，比如 Q-7K2M9P
  source        text NOT NULL DEFAULT 'site' CHECK (source IN ('site','portal')),
  client_id     bigint REFERENCES clients(id),     -- 门户里约的、或转成客户以后
  case_id       bigint REFERENCES cases(id),
  person_id     bigint REFERENCES client_people(id),
  name_zh       text,                              -- 中文姓名（可空：外国客户）
  en_first      text,
  en_last       text,
  sex           text CHECK (sex IN ('F','M')),
  email         text,
  phone         text,
  wechat        text,
  whatsapp      text,
  country       text,
  languages     text[] NOT NULL DEFAULT '{}',
  services      text[] NOT NULL DEFAULT '{}',      -- freeze / own_egg_surrogacy / donor_egg_surrogacy / donor_match / consult
  about         jsonb NOT NULL DEFAULT '{}',       -- 年龄、做过试管没有、有没有冻卵 / 胚胎、打算什么时候开始、想说的话
  meeting       jsonb NOT NULL DEFAULT '{}',       -- { method: zoom|wechat|phone, timezone, slots: [iso...], any_time, topic }
  status        text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','scheduled','converted','closed')),
  meeting_id    bigint REFERENCES meetings(id),
  handled_by    bigint REFERENCES users(id),
  staff_note    text,
  ip            text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inquiries_status_idx ON inquiries(status, created_at DESC);
CREATE INDEX inquiries_case_idx ON inquiries(case_id);
