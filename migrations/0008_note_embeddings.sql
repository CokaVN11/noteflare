-- Semantic search: one embedding per note, computed by Workers AI after a note is
-- written. The table is a cache. Dropping it loses nothing, because the next search
-- or POST /api/v1/search/reindex rebuilds it from the notes.
CREATE TABLE IF NOT EXISTS note_embeddings (
  user_id      TEXT NOT NULL,
  note_id      TEXT NOT NULL,
  vec          BLOB NOT NULL,     -- L2-normalized float32 array, so cosine similarity is a dot product
  model        TEXT NOT NULL,     -- the embedding model that made vec
  content_hash TEXT NOT NULL,     -- SHA-256 of model + the text that was embedded
  updated_at   INTEGER NOT NULL,  -- notes.updated_at of the version that was embedded
  PRIMARY KEY (user_id, note_id)
);
