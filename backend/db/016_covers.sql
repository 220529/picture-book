-- 缩略图随已授权阅读图一起删除。恢复时从已验证的阅读图重新生成。
ALTER TABLE assets ADD COLUMN thumbnail bytea
  CHECK (thumbnail IS NULL OR (purpose='reading' AND octet_length(thumbnail)<=65536));
