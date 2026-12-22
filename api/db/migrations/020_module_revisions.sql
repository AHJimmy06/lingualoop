ALTER TABLE lingualoop_modules
  ADD COLUMN revision_of UUID REFERENCES lingualoop_modules(id) ON DELETE RESTRICT;

-- One successor per published module: drafts are edited in place, then published.
CREATE UNIQUE INDEX lingualoop_modules_one_revision_idx
  ON lingualoop_modules (revision_of) WHERE revision_of IS NOT NULL;
