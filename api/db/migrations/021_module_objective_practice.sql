ALTER TABLE lingualoop_module_sections ADD COLUMN objective_practice JSONB
  CHECK (objective_practice IS NULL OR jsonb_typeof(objective_practice) = 'object');

ALTER TABLE lingualoop_practices
  ADD COLUMN module_id UUID,
  ADD COLUMN module_section_id TEXT,
  ADD CONSTRAINT lingualoop_practices_module_section_pair CHECK ((module_id IS NULL) = (module_section_id IS NULL)),
  ADD CONSTRAINT lingualoop_practices_module_section_ref FOREIGN KEY (module_id, module_section_id)
    REFERENCES lingualoop_module_sections (module_id, section_id) ON DELETE RESTRICT,
  ADD UNIQUE (module_id, module_section_id);
