-- 已发布的旧页只有阅读图，继续使用原编号。仅为新任务和仍在排队的绘制分配原图编号。
ALTER TABLE job_items
  ADD COLUMN original_id uuid UNIQUE,
  ADD COLUMN original_ready boolean NOT NULL DEFAULT false,
  ADD COLUMN reading_checksum text,
  ADD COLUMN reading_bytes integer CHECK (reading_bytes>0),
  ADD CONSTRAINT reading_manifest CHECK ((reading_checksum IS NULL)=(reading_bytes IS NULL)),
  ADD COLUMN copy_from uuid;
ALTER TABLE job_items ALTER COLUMN original_id SET DEFAULT gen_random_uuid();
UPDATE job_items SET original_id=gen_random_uuid() WHERE state='queued';

ALTER TABLE assets DROP CONSTRAINT assets_purpose_check;
ALTER TABLE assets
  ADD CONSTRAINT assets_purpose_check CHECK (purpose IN ('original','reading','export')),
  ADD COLUMN original_id uuid UNIQUE,
  ADD COLUMN original_purpose text GENERATED ALWAYS AS ('original'::text) STORED,
  ADD CONSTRAINT reading_source CHECK (original_id IS NULL OR purpose='reading'),
  ADD FOREIGN KEY (work_id,original_id,original_purpose) REFERENCES assets(work_id,id,purpose);
