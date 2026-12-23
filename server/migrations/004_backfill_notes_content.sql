-- 003 was meant to copy `body` into `content`, but its WHERE clause matched no rows,
-- so notes written before it show up blank. Notes that already have content are left alone.
UPDATE notes SET content = body WHERE content IS NULL OR content = '';
