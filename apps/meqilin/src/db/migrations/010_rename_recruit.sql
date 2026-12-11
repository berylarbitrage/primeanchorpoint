-- 对接的内部名字从早期代号 gbc 改成 recruit（美麒麟招募网站）。只改名，数据不动。
ALTER TABLE donors RENAME COLUMN gbc_application_id TO recruit_application_id;
ALTER TABLE donors RENAME COLUMN gbc_status TO recruit_status;
ALTER TABLE donors RENAME COLUMN gbc_synced_at TO recruit_synced_at;
ALTER INDEX donors_gbc_key RENAME TO donors_recruit_key;
ALTER TABLE gbc_outbox RENAME TO recruit_outbox;
ALTER INDEX gbc_outbox_due RENAME TO recruit_outbox_due;
