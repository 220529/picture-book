CREATE TABLE account_recovery (
  user_id uuid PRIMARY KEY REFERENCES accounts,
  digest text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE invitations ADD COLUMN id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE exports ADD COLUMN format text NOT NULL DEFAULT 'book' CHECK(format IN ('book','images'));
ALTER TABLE picture_books ADD COLUMN image_model text;
CREATE INDEX conversation_attempt ON private_messages(work_id);
CREATE INDEX text_pending ON usage_ledger(sent_at) WHERE state='reserved' AND kind='text';
