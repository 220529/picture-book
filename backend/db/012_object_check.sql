-- 远端删除后留一个窗口，再查迟到对象和未完成分片。
ALTER TABLE pending_cleanup ADD COLUMN first_deleted_at timestamptz;
