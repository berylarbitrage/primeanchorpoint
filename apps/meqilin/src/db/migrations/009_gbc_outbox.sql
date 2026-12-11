-- 美麒麟 → GBC：捐献者状态变了（面试过了、上架、匹配、结案、取消资格），把状态推回 GBC。
-- 先进发件箱（和业务在同一个事务里），提交后再发；失败的过一会儿重试。
CREATE TABLE gbc_outbox (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  donor_id    bigint NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
  payload     jsonb NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  last_error  text,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gbc_outbox_due ON gbc_outbox (next_try_at) WHERE sent_at IS NULL;
