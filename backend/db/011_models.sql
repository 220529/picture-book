-- 使用分为计费单位，零价只用于模拟器。旧任务保留原有模拟模型和原配额。
ALTER TABLE libraries ADD COLUMN daily_text int NOT NULL DEFAULT 100 CHECK(daily_text>=0),
  ADD COLUMN daily_fen int NOT NULL DEFAULT 0 CHECK(daily_fen>=0);
ALTER TABLE memberships ADD COLUMN daily_text int NOT NULL DEFAULT 0 CHECK(daily_text>=0),
  ADD COLUMN daily_fen int NOT NULL DEFAULT 0 CHECK(daily_fen>=0),
  ADD COLUMN models text[] NOT NULL DEFAULT ARRAY['mock','writer'];
UPDATE memberships SET daily_text=100 WHERE role='admin';
CREATE TABLE model_catalog (
  code text PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('image','text')),
  enabled boolean NOT NULL DEFAULT false, preferred boolean NOT NULL DEFAULT false,
  CHECK (NOT preferred OR enabled)
);
CREATE UNIQUE INDEX preferred_model ON model_catalog(kind) WHERE preferred;
INSERT INTO model_catalog SELECT 'mock','image',enabled,enabled FROM model_settings;
INSERT INTO model_catalog(code,kind) VALUES ('sketch','image'),('writer','text');
ALTER TABLE jobs ADD COLUMN model_version text NOT NULL DEFAULT 'local-1',
  ADD COLUMN character_id uuid;
ALTER TABLE page_trials ADD COLUMN model text NOT NULL DEFAULT 'mock',
  ADD COLUMN model_version text NOT NULL DEFAULT 'local-1';
ALTER TABLE usage_ledger DROP CONSTRAINT usage_ledger_check,
  ADD COLUMN kind text NOT NULL DEFAULT 'image' CHECK(kind IN ('image','text')),
  ADD COLUMN model text NOT NULL DEFAULT 'mock',
  ADD COLUMN model_version text NOT NULL DEFAULT 'local-1',
  ADD COLUMN estimate_fen integer NOT NULL DEFAULT 0 CHECK(estimate_fen>=0),
  ADD COLUMN actual_fen integer CHECK(actual_fen>=0),
  ADD COLUMN sent_at timestamptz,
  ADD COLUMN operation_id uuid,
  ADD COLUMN fingerprint text,
  ADD CONSTRAINT valid_reservation CHECK (item_id IS NOT NULL OR state<>'reserved' OR kind='text'),
  ADD CONSTRAINT text_operation UNIQUE(library_id,actor_id,operation_id);
UPDATE usage_ledger SET actual_fen=0 WHERE state IN ('settled','released');
CREATE INDEX ledger_history ON usage_ledger(library_id,usage_day,actor_id);
CREATE TABLE private_messages (
  attempt_id uuid PRIMARY KEY REFERENCES usage_ledger,
  library_id uuid NOT NULL,actor_id uuid NOT NULL,work_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),question text NOT NULL,answer jsonb NOT NULL,
  FOREIGN KEY(library_id,actor_id) REFERENCES memberships,
  FOREIGN KEY(library_id,work_id,actor_id) REFERENCES works(library_id,id,owner_id) ON DELETE CASCADE
);
CREATE INDEX private_conversation ON private_messages(library_id,actor_id,work_id,created_at);
