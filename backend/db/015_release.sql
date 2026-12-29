-- 放行与模型配置独立。暂停后仍可登录、核账、撤销、下载和完成在途文件恢复。
CREATE TABLE release_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  mode text NOT NULL CHECK(mode IN ('readonly','paused','active')),
  changed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO release_control(mode) VALUES ('readonly');
