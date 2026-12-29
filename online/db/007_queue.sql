-- 排队时间用于观察积压，轮转时间用于让下一件作品和导出有机会执行。
ALTER TABLE jobs ADD COLUMN ready_at timestamptz,
  ADD COLUMN stop_requested boolean NOT NULL DEFAULT false;
UPDATE jobs SET ready_at=created_at;
ALTER TABLE jobs ALTER COLUMN ready_at SET DEFAULT now(), ALTER COLUMN ready_at SET NOT NULL;
ALTER TABLE job_items ADD COLUMN upload_wait_at timestamptz,
  ADD COLUMN failures integer NOT NULL DEFAULT 0,
  ADD COLUMN failure_kind text CHECK (failure_kind IN ('storage','processing','throttled'));
UPDATE job_items i SET upload_wait_at=j.created_at FROM jobs j WHERE j.id=i.job_id
  AND i.state='sending' AND i.upload_checksum IS NOT NULL AND NOT i.original_ready;
ALTER TABLE exports ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN failures integer NOT NULL DEFAULT 0,
  ADD COLUMN failure_kind text CHECK (failure_kind IN ('storage','disk'));
ALTER TABLE pending_cleanup ADD COLUMN failures integer NOT NULL DEFAULT 0;
CREATE INDEX waiting_images ON job_items(library_id,state) WHERE state IN ('queued','sending');
CREATE INDEX waiting_exports ON exports(retry_at) WHERE state='queued';

CREATE FUNCTION retry_delay(previous_failures integer) RETURNS interval
  LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT make_interval(secs => least(300,5 * (1 << least(previous_failures,6))))
  $$;

CREATE TABLE worker_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  checked_at timestamptz,
  free_bytes bigint,
  disk_issue text CHECK (disk_issue IN ('disk','unavailable')),
  model_retry_at timestamptz
);
INSERT INTO worker_state DEFAULT VALUES;
CREATE VIEW dispatch_status AS SELECT checked_at,free_bytes,disk_issue,model_retry_at,
  CASE WHEN checked_at IS NULL OR checked_at < now()-interval '90 seconds' THEN 'worker'
    WHEN disk_issue IS NOT NULL THEN disk_issue
    WHEN EXISTS (SELECT 1 FROM job_items WHERE state='sending' AND failure_kind='storage') THEN 'storage'
    WHEN model_retry_at>now() THEN 'throttled' END AS pause
  FROM worker_state;
