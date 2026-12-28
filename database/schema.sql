PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL, style TEXT NOT NULL,
  cast TEXT NOT NULL, created TEXT NOT NULL,
  audience INTEGER NOT NULL, layout TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pages (
  book TEXT NOT NULL REFERENCES books(id), num INTEGER NOT NULL,
  text TEXT NOT NULL, prompt TEXT NOT NULL, image TEXT, model TEXT, error TEXT,
  PRIMARY KEY (book,num)
);
CREATE TABLE IF NOT EXISTS book_context (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  original TEXT, setting TEXT
);
CREATE TABLE IF NOT EXISTS book_formats (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  spec TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS book_drawing (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, model TEXT NOT NULL, concurrency INTEGER NOT NULL,
  size TEXT, quality TEXT, automatic INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS book_references (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE, image TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS book_folders (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  name TEXT NOT NULL UNIQUE
);

-- 仅显式创建的画风版本共享故事编号，独立创作的同名绘本互不关联。
CREATE TABLE IF NOT EXISTS book_editions (
  book TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  story TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS story_editions ON book_editions(story);

-- 每个原版仅留最近一次设计的状态。正文、画面要求、模型配置不进入任务摘要。
CREATE TABLE IF NOT EXISTS edition_tasks (
  source TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  id TEXT NOT NULL UNIQUE, started INTEGER NOT NULL, draw INTEGER NOT NULL,
  result TEXT REFERENCES books(id) ON DELETE CASCADE, error TEXT
);

-- 每次确认绘制都新建任务。已关闭任务中仍为 queued 的页从未发送。
CREATE TABLE IF NOT EXISTS draw_jobs (
  id INTEGER PRIMARY KEY,
  book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, model TEXT NOT NULL, concurrency INTEGER NOT NULL,
  origin TEXT, size TEXT, quality TEXT,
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
-- 提交后独立保存书稿。任务列表只读摘要，不返回原文、参考图和分镜。
CREATE TABLE IF NOT EXISTS manuscripts (
  id TEXT PRIMARY KEY, revision INTEGER NOT NULL, title TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('queued','running','ready','failed','saved','discarded')),
  created INTEGER NOT NULL, started INTEGER, pages INTEGER NOT NULL DEFAULT 0,
  input TEXT, plan TEXT, reference TEXT, error TEXT, book TEXT REFERENCES books(id)
);
-- 每页只保留最后一次试画，书稿结束或重新分镜成功时释放。
CREATE TABLE IF NOT EXISTS manuscript_trials (
  manuscript TEXT NOT NULL REFERENCES manuscripts(id), num INTEGER NOT NULL,
  ticket TEXT NOT NULL UNIQUE, adopted INTEGER NOT NULL DEFAULT 0,
  signature TEXT NOT NULL, anchor TEXT, model TEXT NOT NULL, provider TEXT NOT NULL,
  size TEXT, quality TEXT, started INTEGER NOT NULL, finished INTEGER NOT NULL,
  format TEXT NOT NULL, image BLOB NOT NULL,
  PRIMARY KEY(manuscript,num)
);
CREATE TRIGGER IF NOT EXISTS close_trials AFTER UPDATE OF state ON manuscripts
WHEN NEW.state IN ('saved','discarded','ready') BEGIN
  DELETE FROM manuscript_trials WHERE manuscript=NEW.id;
END;
PRAGMA user_version = 6;
