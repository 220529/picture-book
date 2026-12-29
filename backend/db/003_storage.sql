-- 在模型调用前分配暂存编号。旧的 sending 项仍可按原编号核对已落盘的图片。
ALTER TABLE job_items
  ADD COLUMN stage_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  ADD COLUMN upload_checksum text,
  ADD COLUMN upload_bytes integer CHECK (upload_bytes>0),
  ADD CONSTRAINT upload_manifest CHECK ((upload_checksum IS NULL)=(upload_bytes IS NULL));

-- 清理记录必须能独立于作品存活。删除作品时也要接管先前重画和过期导出留下的清理任务。
ALTER TABLE pending_cleanup
  ADD COLUMN work_id uuid,
  ADD COLUMN staged boolean NOT NULL DEFAULT false,
  ADD COLUMN retry_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX cleanup_work ON pending_cleanup(work_id);
ALTER TABLE exports ADD COLUMN retry_at timestamptz NOT NULL DEFAULT now();
