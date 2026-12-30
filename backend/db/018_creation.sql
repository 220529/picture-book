-- 同一账号在不同书库分别保存未建书草稿。已有书稿的编辑缓冲随作品删除。
ALTER TABLE memberships ADD COLUMN creation jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN scratch jsonb NOT NULL DEFAULT '{}';
ALTER TABLE picture_books ADD COLUMN scratch jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN formats jsonb NOT NULL DEFAULT '{}';

CREATE TABLE book_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_id uuid NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text NOT NULL,
  job_id uuid,
  snapshot jsonb NOT NULL,
  UNIQUE(work_id,job_id)
);
CREATE INDEX recent_versions ON book_versions(work_id,created_at DESC);
CREATE TABLE drawing_records (
  attempt_id uuid PRIMARY KEY,
  work_id uuid NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  reading_id uuid NOT NULL,
  num integer NOT NULL CHECK (num BETWEEN 1 AND 48),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  params jsonb NOT NULL
);
CREATE INDEX recent_drawings ON drawing_records(work_id,created_at DESC);
CREATE INDEX drawing_source ON drawing_records(work_id,reading_id,created_at DESC);
