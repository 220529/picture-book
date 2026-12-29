-- 旧稿只有逐页正文。原文独立保存，不能从已改写的正文反推。
ALTER TABLE picture_books ADD COLUMN story text,
  ADD COLUMN characters text,
  ADD COLUMN frame text CHECK(frame IN ('landscape','portrait','square'));
ALTER TABLE pages ADD COLUMN scene text;
ALTER TABLE jobs ADD COLUMN trial boolean NOT NULL DEFAULT false;

-- 未采用的试画只对作者可见，不进入正文、导出和恢复点。
CREATE TABLE page_trials (
  work_id uuid NOT NULL,
  num integer NOT NULL,
  reading_id uuid NOT NULL UNIQUE,
  purpose text GENERATED ALWAYS AS ('reading'::text) STORED,
  PRIMARY KEY(work_id,num),
  FOREIGN KEY(work_id,num) REFERENCES pages ON DELETE CASCADE,
  FOREIGN KEY(work_id,reading_id,purpose) REFERENCES assets(work_id,id,purpose) ON DELETE CASCADE
);
