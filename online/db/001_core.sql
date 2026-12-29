CREATE TABLE accounts (
  id uuid PRIMARY KEY,
  login text UNIQUE NOT NULL,
  password_hash text,
  factor text,
  last_step bigint,
  manages_models boolean NOT NULL DEFAULT false,
  CHECK (NOT manages_models OR factor IS NOT NULL)
);
CREATE TABLE libraries (
  id uuid PRIMARY KEY,
  daily_images integer NOT NULL DEFAULT 0 CHECK (daily_images >= 0)
);
CREATE TABLE memberships (
  library_id uuid NOT NULL REFERENCES libraries,
  user_id uuid NOT NULL REFERENCES accounts,
  role text NOT NULL CHECK (role IN ('admin','creator')),
  daily_images integer NOT NULL DEFAULT 0 CHECK (daily_images >= 0),
  disabled boolean NOT NULL DEFAULT false,
  PRIMARY KEY (library_id,user_id)
);
CREATE TABLE invitations (
  digest text PRIMARY KEY,
  library_id uuid NOT NULL REFERENCES libraries,
  user_id uuid,
  daily_images integer NOT NULL DEFAULT 0 CHECK (daily_images>=0),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
  FOREIGN KEY (library_id,user_id) REFERENCES memberships
);
CREATE TABLE recovery_codes (
  user_id uuid NOT NULL REFERENCES accounts,
  digest text NOT NULL,
  PRIMARY KEY (user_id,digest)
);
CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  digest text UNIQUE NOT NULL,
  library_id uuid NOT NULL,
  user_id uuid NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  active_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (library_id,user_id) REFERENCES memberships
);
CREATE INDEX session_member ON sessions(library_id,user_id);
CREATE TABLE throttles (
  key text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  library_id uuid NOT NULL REFERENCES libraries,
  actor_id uuid NOT NULL REFERENCES accounts,
  action text NOT NULL,
  target_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE model_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO model_settings DEFAULT VALUES;
CREATE TABLE works (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
  confirmed boolean NOT NULL DEFAULT false,
  sample boolean NOT NULL DEFAULT false CHECK (NOT sample OR confirmed),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (library_id,owner_id) REFERENCES memberships,
  UNIQUE (library_id,id,owner_id),
  UNIQUE (id,kind)
);
CREATE INDEX shelf ON works(library_id,owner_id,updated_at DESC);
CREATE TABLE picture_books (
  work_id uuid PRIMARY KEY,
  kind text NOT NULL DEFAULT 'book' CHECK (kind='book'),
  style text NOT NULL,
  FOREIGN KEY (work_id,kind) REFERENCES works(id,kind) ON DELETE CASCADE
);
CREATE TABLE assets (
  id uuid PRIMARY KEY,
  work_id uuid NOT NULL REFERENCES works ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('reading','export')),
  checksum text NOT NULL,
  bytes integer NOT NULL CHECK (bytes>0),
  UNIQUE (work_id,id,purpose)
);
CREATE TABLE pages (
  work_id uuid NOT NULL REFERENCES picture_books ON DELETE CASCADE,
  num integer NOT NULL CHECK (num BETWEEN 1 AND 48),
  body text NOT NULL,
  prompt text NOT NULL,
  reading_id uuid,
  purpose text NOT NULL DEFAULT 'reading' CHECK (purpose='reading'),
  PRIMARY KEY(work_id,num),
  FOREIGN KEY(work_id,reading_id,purpose) REFERENCES assets(work_id,id,purpose)
);
CREATE TABLE jobs (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  work_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  fingerprint text NOT NULL,
  revision integer NOT NULL,
  model text NOT NULL,
  state text NOT NULL CHECK (state IN ('active','review','cancelled','done')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (library_id,work_id,actor_id) REFERENCES works(library_id,id,owner_id) ON DELETE CASCADE,
  UNIQUE (library_id,actor_id,operation_id),
  UNIQUE (library_id,actor_id,id)
);
CREATE UNIQUE INDEX one_busy_job ON jobs(work_id) WHERE state IN ('active','review');
CREATE TABLE job_items (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  job_id uuid NOT NULL,
  num integer NOT NULL,
  state text NOT NULL CHECK (state IN ('queued','sending','done','cancelled','review')),
  lease uuid,
  lease_until timestamptz,
  UNIQUE(job_id,num),
  UNIQUE(library_id,actor_id,id),
  FOREIGN KEY (library_id,actor_id,job_id) REFERENCES jobs(library_id,actor_id,id) ON DELETE CASCADE
);
CREATE INDEX dispatch ON job_items(state,lease_until);
CREATE TABLE usage_ledger (
  attempt_id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  item_id uuid UNIQUE,
  usage_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Shanghai')::date),
  state text NOT NULL CHECK (state IN ('reserved','settled','review','released')),
  FOREIGN KEY (library_id,actor_id) REFERENCES memberships,
  FOREIGN KEY (library_id,actor_id,item_id) REFERENCES job_items(library_id,actor_id,id)
    ON DELETE SET NULL (item_id),
  CHECK (item_id IS NOT NULL OR state <> 'reserved')
);
CREATE INDEX usage_by_day ON usage_ledger(library_id,usage_day,actor_id) WHERE state <> 'released';
CREATE TABLE exports (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  work_id uuid NOT NULL,
  title text NOT NULL,
  revision integer NOT NULL,
  state text NOT NULL CHECK (state IN ('queued','done','cancelled')),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
  FOREIGN KEY (library_id,work_id,actor_id) REFERENCES works(library_id,id,owner_id) ON DELETE CASCADE,
  UNIQUE (work_id,id)
);
CREATE TABLE export_pages (
  work_id uuid NOT NULL,
  export_id uuid NOT NULL,
  num integer NOT NULL,
  body text NOT NULL,
  reading_id uuid NOT NULL,
  purpose text NOT NULL DEFAULT 'reading' CHECK (purpose='reading'),
  PRIMARY KEY(export_id,num),
  FOREIGN KEY(work_id,export_id) REFERENCES exports(work_id,id) ON DELETE CASCADE,
  FOREIGN KEY(work_id,reading_id,purpose) REFERENCES assets(work_id,id,purpose)
);
CREATE TABLE cleanups (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  requester uuid NOT NULL,
  FOREIGN KEY(library_id,requester) REFERENCES memberships
);
CREATE TABLE pending_cleanup (
  asset_id uuid PRIMARY KEY,
  cleanup_id uuid REFERENCES cleanups
);
