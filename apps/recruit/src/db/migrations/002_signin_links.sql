-- 邮件里的一次性登录链接（"Email me a sign-in link"）：存 sha256，1 小时有效，用一次就作废。
ALTER TABLE users ADD COLUMN login_token text;
ALTER TABLE users ADD COLUMN login_expires_at timestamptz;
CREATE UNIQUE INDEX users_login_token ON users (login_token) WHERE login_token IS NOT NULL;
-- 从美麒麟内部门户直接登录进来的团队成员（第一次进来时自动建账号）
ALTER TABLE users ADD COLUMN meqilin_user_id bigint;
