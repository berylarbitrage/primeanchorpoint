-- 员工权限（管理员勾选）+ 对接机构的地址、网址、启用状态

ALTER TABLE users ADD COLUMN permissions text[] NOT NULL DEFAULT '{}';
UPDATE users SET permissions = '{client.contact,client.edit,step.work,match,donor.create,donor.identity,doc.sensitive}' WHERE role = 'cs';
UPDATE users SET permissions = '{step.work,doc.sensitive}' WHERE role = 'ip_coord';

ALTER TABLE organizations
  ADD COLUMN address    text,
  ADD COLUMN website    text,
  ADD COLUMN active     boolean NOT NULL DEFAULT true,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- 诊所必须有联系人：在接口层校验（至少一位，姓名 + 电话或邮箱），这里只保证是数组
ALTER TABLE organizations ADD CONSTRAINT contacts_is_array CHECK (jsonb_typeof(contacts) = 'array');
