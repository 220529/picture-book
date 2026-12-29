DELETE FROM invitations i USING accounts a,memberships m
WHERE i.user_id=a.id AND m.user_id=a.id AND m.role='admin' AND a.password_hash IS NULL;
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_check;
ALTER TABLE accounts DROP COLUMN IF EXISTS factor;
ALTER TABLE accounts DROP COLUMN IF EXISTS last_step;
DROP TABLE IF EXISTS recovery_codes;
