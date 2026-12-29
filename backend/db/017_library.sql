-- 主线制作页的选项与原文、逐页分镜放在同一修订下，仅作者可见。
ALTER TABLE picture_books ADD COLUMN options jsonb NOT NULL DEFAULT '{}'
  CHECK (jsonb_typeof(options)='object' AND octet_length(options::text)<=65536);
ALTER TABLE picture_books ADD COLUMN portrait text CHECK (length(portrait)<=393216);
ALTER TABLE jobs ADD COLUMN use_portrait boolean NOT NULL DEFAULT false,
  ADD COLUMN use_scenes boolean NOT NULL DEFAULT true, ADD COLUMN finished_at timestamptz;
ALTER TABLE picture_books ADD COLUMN read_at timestamptz;
ALTER TABLE works ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE memberships ADD COLUMN typography jsonb NOT NULL DEFAULT '{}';
ALTER TABLE private_messages ADD COLUMN thread_id uuid;
CREATE INDEX conversation_threads ON private_messages(library_id,actor_id,thread_id,created_at);
ALTER TABLE jobs ADD COLUMN complete_redraw boolean NOT NULL DEFAULT false;
