-- DabzAudio Community Hub schema (PostgreSQL)
-- Run this in Railway Postgres "Query" tool (or psql)

CREATE TABLE IF NOT EXISTS posts (
  id BIGSERIAL PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('forum','blog')),
  category TEXT NOT NULL DEFAULT 'General',
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT 'Anonymous',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS comments (
  id BIGSERIAL PRIMARY KEY,
  post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT 'Anonymous',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_posts_type_created ON posts(type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_post_created ON comments(post_id, created_at ASC);

-- Replies can answer another comment on the same post.
ALTER TABLE comments ADD COLUMN IF NOT EXISTS parent_id BIGINT REFERENCES comments(id) ON DELETE CASCADE;

-- One view per browser for a release card.
ALTER TABLE posts ADD COLUMN IF NOT EXISTS views INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS post_views (
  post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  client_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (post_id, client_key)
);

-- A like is anonymous, or it carries the name the viewer chose.
CREATE TABLE IF NOT EXISTS post_likes (
  post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  client_key TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT 'Anonymous',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (post_id, client_key)
);

-- Optional hero image for posts
ALTER TABLE posts ADD COLUMN IF NOT EXISTS image_url TEXT;

-- Forum album cards. Null on questions and blog posts.
ALTER TABLE posts ADD COLUMN IF NOT EXISTS card JSONB;

-- Reuse a cover that was already uploaded, keyed by the image bytes.
CREATE TABLE IF NOT EXISTS forum_covers (
  content_hash TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Public-domain featured cards. Separate from forum posts and artist album cards.
CREATE TABLE IF NOT EXISTS featured_releases (
  id BIGSERIAL PRIMARY KEY,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  year INTEGER,
  kind TEXT NOT NULL DEFAULT 'single',
  note TEXT NOT NULL DEFAULT '',
  cover_url TEXT NOT NULL,
  listen_url TEXT NOT NULL,
  audio_url TEXT,
  license TEXT NOT NULL DEFAULT 'Public domain',
  genre TEXT NOT NULL DEFAULT 'Other',
  views INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source, source_id)
);

ALTER TABLE featured_releases ADD COLUMN IF NOT EXISTS genre TEXT NOT NULL DEFAULT 'Other';

CREATE TABLE IF NOT EXISTS featured_views (
  featured_id BIGINT NOT NULL REFERENCES featured_releases(id) ON DELETE CASCADE,
  client_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (featured_id, client_key)
);
