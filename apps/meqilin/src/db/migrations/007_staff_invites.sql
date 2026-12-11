-- 员工账号：姓名分开、要邮箱；不再由管理员设初始密码，改成发邀请链接让本人设，忘记密码发重设链接。
ALTER TABLE users ADD COLUMN first_name text;
ALTER TABLE users ADD COLUMN last_name text;
ALTER TABLE users ADD COLUMN email text;
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN invite_token text;           -- sha256(token)，用过即清
ALTER TABLE users ADD COLUMN invite_expires_at timestamptz;
ALTER TABLE users ADD COLUMN invited_at timestamptz;
ALTER TABLE users ADD COLUMN activated_at timestamptz;   -- 本人第一次设好密码的时间
CREATE UNIQUE INDEX users_email_key ON users (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX users_invite_token_key ON users (invite_token) WHERE invite_token IS NOT NULL;

-- 旧账号：已经有密码的视为已开通；姓名有空格按 First Last 拆，中文名第一个字当姓
UPDATE users SET activated_at = created_at WHERE password_hash IS NOT NULL;
UPDATE users SET first_name = split_part(display_name, ' ', 1), last_name = substr(display_name, length(split_part(display_name, ' ', 1)) + 2) WHERE display_name LIKE '% %';
UPDATE users SET last_name = left(display_name, 1), first_name = substr(display_name, 2) WHERE display_name NOT LIKE '% %';
