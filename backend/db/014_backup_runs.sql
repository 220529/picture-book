CREATE TABLE backup_runs (
  id uuid PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  snapshot_at timestamptz,
  result text NOT NULL CHECK(result IN ('running','ok','failed')),
  mirrored boolean NOT NULL DEFAULT false,
  works integer,images integer
);
CREATE INDEX latest_backup ON backup_runs(started_at DESC);
