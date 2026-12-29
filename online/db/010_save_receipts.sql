-- 只保留操作号、参数摘要和返回值。删除作品后只留已处理的操作号，迟到重试不能重新建书。
CREATE TABLE save_receipts (
  library_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  fingerprint text,
  work_id uuid,
  revision integer,
  PRIMARY KEY(library_id,actor_id,operation_id),
  FOREIGN KEY(library_id,actor_id) REFERENCES memberships,
  FOREIGN KEY(library_id,work_id,actor_id) REFERENCES works(library_id,id,owner_id),
  CHECK ((work_id IS NULL)=(revision IS NULL) AND (work_id IS NULL)=(fingerprint IS NULL))
);
CREATE INDEX save_receipts_work ON save_receipts(work_id);
