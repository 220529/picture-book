-- 当前每件作品只有一名作者。管理员预览不读取或修改作者的阅读位置。
ALTER TABLE picture_books ADD COLUMN reading_page integer CHECK (reading_page BETWEEN 1 AND 48);
