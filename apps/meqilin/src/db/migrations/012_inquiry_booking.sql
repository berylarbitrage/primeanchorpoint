-- 客户网站约会议升级：选顾问的空闲时段（slot_at）、私人状态链接（只存哈希）、访客语言（发确认邮件、状态页用）
ALTER TABLE inquiries ADD COLUMN lang text NOT NULL DEFAULT 'zh';
ALTER TABLE inquiries ADD COLUMN slot_at timestamptz;          -- 访客在网站上选的顾问空闲时段（没选就是空，用 meeting.slots 里自己提的时间）
ALTER TABLE inquiries ADD COLUMN token_hash text;              -- 状态链接 /consult/s/<token> 的 sha256；链接本身只发给访客
ALTER TABLE inquiries ADD COLUMN cancelled_by_visitor boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX inquiries_token_idx ON inquiries(token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX inquiries_slot_idx ON inquiries(slot_at) WHERE slot_at IS NOT NULL;
