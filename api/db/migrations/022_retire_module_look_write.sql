ALTER TABLE lingualoop_module_activities DROP CONSTRAINT lingualoop_module_activities_type_check;
ALTER TABLE lingualoop_module_activities ADD CONSTRAINT lingualoop_module_activities_type_check CHECK (type IN (
  'match-pictures-words', 'build-sentence', 'fill-blank', 'read-choose', 'listen-decide',
  'reveal-card', 'look-write', 'retired-look-write'
));

-- Keep historical attempt foreign keys and their original activity content intact.
UPDATE lingualoop_module_activities AS activity SET type = 'retired-look-write'
WHERE activity.type = 'look-write' AND EXISTS (
  SELECT 1 FROM lingualoop_module_attempts AS attempt WHERE attempt.activity_id = activity.id
);

DELETE FROM lingualoop_module_visuals AS visual
USING lingualoop_module_activities AS activity
WHERE visual.activity_id = activity.id AND activity.type = 'look-write';

DELETE FROM lingualoop_module_activities WHERE type = 'look-write';
