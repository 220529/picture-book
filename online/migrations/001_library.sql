-- 新站空库。时间均为 UTC 毫秒，业务编号由服务端生成。
CREATE TABLE libraries (
  id uuid PRIMARY KEY,
  daily_limit integer NOT NULL CHECK (daily_limit > 0)
);
CREATE TABLE accounts (
  id uuid PRIMARY KEY,
  login text UNIQUE NOT NULL,
  password_hash text,
  factor text,
  last_step bigint,
  disabled_at bigint
);
CREATE TABLE memberships (
  library_id uuid NOT NULL REFERENCES libraries,
  user_id uuid NOT NULL REFERENCES accounts,
  role text NOT NULL CHECK (role IN ('admin','creator','reader')),
  daily_limit integer NOT NULL CHECK (daily_limit > 0),
  PRIMARY KEY (library_id,user_id)
);
CREATE TABLE invitations (
  digest text PRIMARY KEY,
  library_id uuid NOT NULL REFERENCES libraries,
  role text NOT NULL CHECK (role IN ('admin','creator','reader')),
  user_id uuid,
  expires_at bigint NOT NULL,
  FOREIGN KEY (library_id,user_id) REFERENCES memberships,
  CHECK (role <> 'admin' OR user_id IS NOT NULL)
);
CREATE TABLE recovery_codes (
  user_id uuid NOT NULL REFERENCES accounts,
  digest text NOT NULL,
  PRIMARY KEY (user_id,digest)
);
CREATE TABLE sessions (
  digest text PRIMARY KEY,
  id uuid UNIQUE NOT NULL,
  library_id uuid NOT NULL,
  user_id uuid NOT NULL,
  issued_at bigint NOT NULL,
  active_at bigint NOT NULL,
  FOREIGN KEY (library_id,user_id) REFERENCES memberships
);
CREATE INDEX sessions_by_user ON sessions (user_id);
CREATE TABLE throttles (
  key_hash text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at bigint NOT NULL
);
CREATE TABLE audit_events (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL REFERENCES libraries,
  actor_id uuid,
  action text NOT NULL,
  target_id uuid,
  occurred_at bigint NOT NULL
);
CREATE INDEX events_by_library ON audit_events(library_id,occurred_at);
CREATE TABLE works (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  deleted_at bigint,
  UNIQUE(library_id,id),
  FOREIGN KEY (library_id,owner_id) REFERENCES memberships
);
CREATE TABLE editions (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  work_id uuid NOT NULL,
  revision integer NOT NULL CHECK(revision > 0),
  updated_at bigint NOT NULL,
  UNIQUE(library_id,id),
  FOREIGN KEY (library_id,work_id) REFERENCES works(library_id,id)
);
CREATE TABLE drafts (
  library_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  revision integer NOT NULL,
  title text NOT NULL,
  style text NOT NULL,
  scenes jsonb NOT NULL,
  PRIMARY KEY(library_id,edition_id,revision),
  FOREIGN KEY (library_id,edition_id) REFERENCES editions(library_id,id)
);
CREATE TABLE assets (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  original_hash text NOT NULL,
  reading_hash text NOT NULL,
  UNIQUE(library_id,edition_id,id),
  FOREIGN KEY (library_id,edition_id) REFERENCES editions(library_id,id)
);
CREATE TABLE pages (
  library_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  num integer NOT NULL CHECK (num > 0),
  asset_id uuid NOT NULL,
  PRIMARY KEY(library_id,edition_id,num),
  FOREIGN KEY (library_id,edition_id,asset_id) REFERENCES assets(library_id,edition_id,id)
);
CREATE TABLE releases (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  revision integer NOT NULL,
  created_at bigint NOT NULL,
  UNIQUE(library_id,id),
  UNIQUE(library_id,edition_id,id),
  FOREIGN KEY(library_id,edition_id,revision) REFERENCES drafts
);
CREATE TABLE release_pages (
  library_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  release_id uuid NOT NULL,
  num integer NOT NULL,
  body text NOT NULL,
  asset_id uuid NOT NULL,
  PRIMARY KEY(library_id,release_id,num),
  FOREIGN KEY(library_id,edition_id,release_id) REFERENCES releases(library_id,edition_id,id),
  FOREIGN KEY(library_id,edition_id,asset_id) REFERENCES assets(library_id,edition_id,id)
);
CREATE TABLE reading_grants (
  library_id uuid NOT NULL,
  user_id uuid NOT NULL,
  release_id uuid NOT NULL,
  revoked_at bigint,
  PRIMARY KEY(library_id,user_id,release_id),
  FOREIGN KEY(library_id,user_id) REFERENCES memberships,
  FOREIGN KEY(library_id,release_id) REFERENCES releases(library_id,id)
);
CREATE TABLE reading_progress (
  library_id uuid NOT NULL,
  user_id uuid NOT NULL,
  release_id uuid NOT NULL,
  num integer NOT NULL,
  revision integer NOT NULL,
  PRIMARY KEY(library_id,user_id,release_id),
  FOREIGN KEY(library_id,user_id) REFERENCES memberships,
  FOREIGN KEY(library_id,release_id,num) REFERENCES release_pages
);
