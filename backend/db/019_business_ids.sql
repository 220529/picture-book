-- PostgreSQL 18。数据库在插入时统一分配业务编号，外键、恢复记录和派生文件沿用已有编号。
ALTER TABLE accounts ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE libraries ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE invitations ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE sessions ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE works ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE jobs ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE job_items ALTER COLUMN id SET DEFAULT uuidv7(),
  ALTER COLUMN original_id SET DEFAULT uuidv7(),
  ADD CONSTRAINT job_page_range CHECK (num BETWEEN 1 AND 48);
ALTER TABLE usage_ledger ALTER COLUMN attempt_id SET DEFAULT uuidv7();
ALTER TABLE exports ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE cleanups ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE backup_runs ALTER COLUMN id SET DEFAULT uuidv7();
ALTER TABLE book_versions ALTER COLUMN id SET DEFAULT uuidv7();

-- 尝试记录随账本恢复。失败请求可能从未产生图片，不能要求 reading_id 始终存在于 assets。
ALTER TABLE drawing_records ADD CONSTRAINT drawing_attempt
  FOREIGN KEY (attempt_id) REFERENCES usage_ledger(attempt_id);
ALTER TABLE export_pages ADD CONSTRAINT export_page_range CHECK (num BETWEEN 1 AND 48);

-- 书页调序、查找来源和清理旧图时按阅读图反查。不同页允许同时缺图。
CREATE UNIQUE INDEX page_reading_once ON pages(reading_id,work_id) WHERE reading_id IS NOT NULL;
CREATE INDEX export_reading ON export_pages(reading_id);
CREATE INDEX jobs_by_work ON jobs(work_id,created_at DESC);
CREATE INDEX membership_by_user ON memberships(user_id,library_id);
CREATE INDEX cleanup_by_request ON pending_cleanup(cleanup_id) WHERE cleanup_id IS NOT NULL;
