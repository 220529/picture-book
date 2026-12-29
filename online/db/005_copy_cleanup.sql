-- 一份未发布的副本可同时属于来源和目标的删除范围。只留编号，文件仍只清理一次。
ALTER TABLE cleanups ADD COLUMN work_id uuid;
ALTER TABLE pending_cleanup ADD COLUMN source_work_id uuid;
CREATE INDEX cleanup_source ON pending_cleanup(source_work_id) WHERE source_work_id IS NOT NULL;
