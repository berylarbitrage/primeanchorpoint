-- 视频通话录像存到自己的存储（Zoom 云端不长期保存）；捐献者和 goodbeginningsclub 招募网站的申请对应。
ALTER TABLE meetings ADD COLUMN recording_doc_id bigint REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE meetings ADD COLUMN zoom_uuid text;              -- 删 Zoom 云端录像要用会议 UUID
ALTER TABLE meetings ADD COLUMN zoom_deleted_at timestamptz; -- 已存好后在 Zoom 删掉的时间

ALTER TABLE donors ADD COLUMN gbc_application_id text;      -- goodbeginningsclub applications.id
ALTER TABLE donors ADD COLUMN gbc_status text;              -- 那边的状态：new / contacted / full_app_pending / …
ALTER TABLE donors ADD COLUMN gbc_synced_at timestamptz;
CREATE UNIQUE INDEX donors_gbc_key ON donors (gbc_application_id) WHERE gbc_application_id IS NOT NULL;
