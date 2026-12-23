-- One lead per form submission. Duplicates saved before this stay in the table, but only
-- the first keeps its submission_id, otherwise the unique index could not be created.
UPDATE leads SET submission_id = NULL
WHERE submission_id = ''
   OR id NOT IN (SELECT MIN(id) FROM leads WHERE submission_id IS NOT NULL GROUP BY submission_id);

-- Leads without a submission_id are not affected: a unique index allows many NULLs.
CREATE UNIQUE INDEX leads_submission_id ON leads (submission_id);
