-- 绑定唯一受控备份库。缺失或接错备份库时，不能把清理报告为成功。
CREATE TABLE backup_binding (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  vault_id uuid
);
INSERT INTO backup_binding DEFAULT VALUES;
ALTER TABLE pending_cleanup ADD COLUMN backup boolean NOT NULL DEFAULT false;
