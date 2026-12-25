PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL, style TEXT NOT NULL,
  cast TEXT NOT NULL, created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pages (
  book TEXT NOT NULL REFERENCES books(id), num INTEGER NOT NULL,
  text TEXT NOT NULL, prompt TEXT NOT NULL, image TEXT, model TEXT, error TEXT,
  PRIMARY KEY (book,num)
);
CREATE TABLE IF NOT EXISTS book_drawing (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, model TEXT NOT NULL, concurrency INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS book_folders (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  name TEXT NOT NULL UNIQUE
);

-- 每次确认绘制都新建任务。已关闭任务中仍为 queued 的页从未发送。
CREATE TABLE IF NOT EXISTS draw_jobs (
  id INTEGER PRIMARY KEY,
  book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, model TEXT NOT NULL, concurrency INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('running','completed','stopped','failed','interrupted')),
  created INTEGER NOT NULL, finished INTEGER
);
CREATE INDEX IF NOT EXISTS draw_history ON draw_jobs(book,id);
CREATE UNIQUE INDEX IF NOT EXISTS draw_active ON draw_jobs(book) WHERE finished IS NULL;
CREATE TABLE IF NOT EXISTS draw_pages (
  job INTEGER NOT NULL REFERENCES draw_jobs(id) ON DELETE CASCADE,
  num INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('queued','sending','saved','failed','unknown')),
  started INTEGER, finished INTEGER, file_id TEXT, error TEXT, reviewed INTEGER,
  PRIMARY KEY(job,num)
);
CREATE INDEX IF NOT EXISTS draw_review ON draw_pages(job,num) WHERE state='unknown' AND reviewed IS NULL;

-- 图片和页面已提交后，离线阅读文件仍可能需要重新导出。
CREATE TABLE IF NOT EXISTS pending_exports (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE
);
PRAGMA user_version = 4;
