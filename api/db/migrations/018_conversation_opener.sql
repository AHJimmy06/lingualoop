ALTER TABLE lingualoop_practices ADD COLUMN conversation_opener TEXT CHECK (
  conversation_opener IS NULL OR
  (activity->>'mode' = 'conversation' AND char_length(conversation_opener) BETWEEN 2 AND 280 AND right(conversation_opener, 1) = '?')
);

ALTER TABLE lingualoop_language_practice_sessions ADD COLUMN conversation_opener TEXT CHECK (
  conversation_opener IS NULL OR
  (activity_snapshot->>'mode' = 'conversation' AND char_length(conversation_opener) BETWEEN 2 AND 280 AND right(conversation_opener, 1) = '?')
);
