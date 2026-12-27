CREATE TABLE jobs (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  revision integer NOT NULL,
  model text NOT NULL,
  created_at bigint NOT NULL,
  state text NOT NULL CHECK (state IN ('active','cancelled','done','review')),
  UNIQUE(library_id,id),
  FOREIGN KEY(library_id,actor_id) REFERENCES memberships,
  FOREIGN KEY(library_id,edition_id,revision) REFERENCES drafts
);
ALTER TABLE editions ADD COLUMN last_job uuid REFERENCES jobs(id);
CREATE UNIQUE INDEX one_active_batch ON jobs (edition_id) WHERE state IN ('active','review');
CREATE TABLE operations (
  library_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  id uuid NOT NULL,
  fingerprint text NOT NULL,
  job_id uuid NOT NULL,
  PRIMARY KEY(library_id,actor_id,id),
  FOREIGN KEY(library_id,actor_id) REFERENCES memberships,
  FOREIGN KEY(library_id,job_id) REFERENCES jobs(library_id,id)
);
CREATE TABLE job_items (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  job_id uuid NOT NULL,
  num integer NOT NULL CHECK (num > 0),
  state text NOT NULL CHECK (state IN ('queued','sending','uploading','done','cancelled','review')),
  attempt_id uuid UNIQUE,
  lease_id uuid,
  lease_until bigint,
  UNIQUE(library_id,id),
  UNIQUE(job_id,num),
  FOREIGN KEY(library_id,job_id) REFERENCES jobs(library_id,id)
);
CREATE INDEX dispatch_queue ON job_items(state,lease_until);
CREATE TABLE usage_ledger (
  library_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  item_id uuid PRIMARY KEY,
  usage_day text NOT NULL,
  state text NOT NULL CHECK (state IN ('reserved','settled','released','review')),
  FOREIGN KEY(library_id,actor_id) REFERENCES memberships,
  FOREIGN KEY(library_id,item_id) REFERENCES job_items(library_id,id)
);
CREATE INDEX daily_usage ON usage_ledger(library_id,usage_day,actor_id);
-- 试画与整本绘制共用全站一个派发名额。
CREATE TABLE dispatch_slot (id integer PRIMARY KEY CHECK(id=1));
INSERT INTO dispatch_slot VALUES(1);
CREATE TABLE exports (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  release_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('queued','packing','done','failed')),
  lease_until bigint,
  lease_id uuid,
  expires_at bigint NOT NULL,
  UNIQUE(library_id,actor_id,release_id),
  FOREIGN KEY(library_id,actor_id) REFERENCES memberships,
  FOREIGN KEY(library_id,release_id) REFERENCES releases(library_id,id)
);
