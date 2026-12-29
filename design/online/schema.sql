-- 只供本目录的空库实验使用。身份由合成会话提供，尚不包含线上凭证、登录和文件传输。
BEGIN;
CREATE TABLE accounts (
  id uuid PRIMARY KEY,
  manages_models boolean NOT NULL DEFAULT false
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

CREATE TABLE works (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  kind text NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  confirmed boolean NOT NULL DEFAULT false,
  sample boolean NOT NULL DEFAULT false CHECK (NOT sample OR confirmed),
  FOREIGN KEY (library_id,owner_id) REFERENCES memberships,
  UNIQUE (library_id,id,owner_id),
  UNIQUE (id,kind)
);
CREATE INDEX shelf ON works (library_id,owner_id,kind);

-- 样品仅为当前作品的标记，朗诵等类型后续独立建表。
CREATE TABLE picture_books (
  work_id uuid PRIMARY KEY,
  kind text NOT NULL DEFAULT 'book' CHECK (kind='book'),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings)='object'),
  FOREIGN KEY (work_id,kind) REFERENCES works(id,kind) ON DELETE CASCADE
);
CREATE TABLE assets (
  id uuid PRIMARY KEY,
  work_id uuid NOT NULL REFERENCES works ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('reference','original','reading','export')),
  UNIQUE (work_id,id,purpose)
);
CREATE TABLE pages (
  work_id uuid NOT NULL REFERENCES picture_books ON DELETE CASCADE,
  num integer NOT NULL CHECK (num > 0),
  body text NOT NULL,
  reading_id uuid,
  purpose text NOT NULL DEFAULT 'reading' CHECK (purpose='reading'),
  PRIMARY KEY (work_id,num),
  FOREIGN KEY (work_id,reading_id,purpose) REFERENCES assets(work_id,id,purpose)
);

-- 本实验一次操作只生成一页。请求号只在同一书库和发起人内去重。
CREATE TABLE jobs (
  id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  work_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  page_num integer NOT NULL CHECK (page_num > 0),
  model text NOT NULL,
  state text NOT NULL CHECK (state IN ('queued','sending','review','cancelled','done')),
  FOREIGN KEY (library_id,work_id,actor_id)
    REFERENCES works(library_id,id,owner_id) ON DELETE CASCADE,
  UNIQUE (library_id,actor_id,operation_id),
  UNIQUE (library_id,actor_id,id)
);
CREATE UNIQUE INDEX one_busy_job ON jobs(work_id)
  WHERE state IN ('queued','sending','review');

-- 此处一次尝试等于一张图。删除作品不应归零已用额度。
-- 任务删除后只断开业务引用。预留释放、已发核对在业务事务内显式处理。
CREATE TABLE usage_ledger (
  attempt_id uuid PRIMARY KEY,
  library_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  job_id uuid UNIQUE,
  usage_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Shanghai')::date),
  state text NOT NULL CHECK (state IN ('reserved','settled','review','released')),
  FOREIGN KEY (library_id,actor_id) REFERENCES memberships,
  FOREIGN KEY (library_id,actor_id,job_id) REFERENCES jobs(library_id,actor_id,id)
    ON DELETE SET NULL (job_id),
  CHECK (job_id IS NOT NULL OR state <> 'reserved')
);
CREATE INDEX usage_by_day ON usage_ledger(library_id,usage_day,actor_id)
  WHERE state <> 'released';

-- 删除事务先把专属文件编号移交清理任务。没有对已删作品的外键。
CREATE TABLE pending_cleanup (
  asset_id uuid PRIMARY KEY,
  cleanup_id uuid NOT NULL,
  requester uuid NOT NULL REFERENCES accounts
);
COMMIT;
