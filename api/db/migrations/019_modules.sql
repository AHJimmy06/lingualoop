CREATE TABLE lingualoop_modules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES lingualoop_accounts(id) ON DELETE RESTRICT,
  title VARCHAR(200) NOT NULL CHECK (char_length(btrim(title)) > 0),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  CHECK ((state = 'published') = (published_at IS NOT NULL))
);
CREATE INDEX lingualoop_modules_teacher_idx ON lingualoop_modules (teacher_id, created_at DESC, id);
CREATE INDEX lingualoop_modules_published_idx ON lingualoop_modules (published_at DESC, id) WHERE state = 'published';

CREATE TABLE lingualoop_module_sections (
  module_id UUID NOT NULL REFERENCES lingualoop_modules(id) ON DELETE RESTRICT,
  section_id VARCHAR(80) NOT NULL CHECK (section_id ~ '^[0-9]+([.][0-9]+)*$'),
  title VARCHAR(200) NOT NULL CHECK (char_length(btrim(title)) > 0),
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (module_id, section_id),
  UNIQUE (module_id, position)
);

-- Payloads are private exercise content and grading keys, not extraction or grounding metadata.
CREATE TABLE lingualoop_module_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id UUID NOT NULL,
  section_id VARCHAR(80) NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  type TEXT NOT NULL CHECK (type IN ('match-pictures-words', 'build-sentence', 'fill-blank',
    'read-choose', 'listen-decide', 'reveal-card', 'look-write')),
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  FOREIGN KEY (module_id, section_id) REFERENCES lingualoop_module_sections(module_id, section_id) ON DELETE RESTRICT,
  UNIQUE (module_id, section_id, position)
);

-- Illustration bytes are kept off the activity JSON path, keyed by the durable activity ID.
CREATE TABLE lingualoop_module_visuals (
  activity_id UUID NOT NULL REFERENCES lingualoop_module_activities(id) ON DELETE RESTRICT,
  target TEXT NOT NULL CHECK (target = 'activity' OR target ~ '^picture-([1-9]|[12][0-9]|3[0-2])$'),
  mime TEXT NOT NULL CHECK (mime = 'image/jpeg'),
  bytes BYTEA NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 1048576),
  PRIMARY KEY (activity_id, target)
);

-- The application inserts attempts only; there is no update/delete or final-grade store path.
CREATE TABLE lingualoop_module_attempts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id UUID NOT NULL REFERENCES lingualoop_accounts(id) ON DELETE RESTRICT,
  activity_id UUID NOT NULL REFERENCES lingualoop_module_activities(id) ON DELETE RESTRICT,
  score DOUBLE PRECISION CHECK (score > '-Infinity'::DOUBLE PRECISION AND score < 'Infinity'::DOUBLE PRECISION),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX lingualoop_module_attempts_history_idx ON lingualoop_module_attempts (student_id, activity_id, created_at, id);
