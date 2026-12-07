CREATE TABLE IF NOT EXISTS board_posts (
  id BIGSERIAL PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'notice',
  title TEXT NOT NULL,
  excerpt TEXT NOT NULL DEFAULT '',
  body_html TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'website',
  external_id TEXT,
  source_url TEXT,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  synced_at TIMESTAMPTZ,
  content_hash TEXT,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT board_posts_source_external_id_key UNIQUE (source, external_id)
);

CREATE INDEX IF NOT EXISTS board_posts_public_list_idx
  ON board_posts (category, is_published, published_at DESC);

ALTER TABLE board_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE board_posts FROM anon, authenticated;
REVOKE ALL ON SEQUENCE board_posts_id_seq FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS admin_account (
  id TEXT PRIMARY KEY,
  password_hash TEXT,
  password_salt TEXT,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE admin_account ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE admin_account FROM anon, authenticated;

INSERT INTO admin_account (id) VALUES ('director') ON CONFLICT (id) DO NOTHING;

-- ─────────────────────────────────────────────────────────────
-- 홈페이지 인입 통계
-- 원본 IP 는 저장하지 않는다. visitor 는 날마다 바뀌는 소금을 섞은 해시라
-- 하루가 지나면 같은 사람인지 알 수 없다.
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS page_views (
  view_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  visitor TEXT NOT NULL DEFAULT '',
  seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  path TEXT NOT NULL,
  page_title TEXT NOT NULL DEFAULT '',
  entry_path TEXT NOT NULL DEFAULT '',
  from_path TEXT NOT NULL DEFAULT '',
  referrer_host TEXT NOT NULL DEFAULT '',
  referrer_kind TEXT NOT NULL DEFAULT 'direct',
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT 'unknown',
  os TEXT NOT NULL DEFAULT '',
  browser TEXT NOT NULL DEFAULT '',
  screen_w INTEGER,
  country TEXT NOT NULL DEFAULT '',
  is_returning BOOLEAN NOT NULL DEFAULT FALSE,
  dwell_ms INTEGER,
  max_scroll SMALLINT
);

CREATE INDEX IF NOT EXISTS page_views_seen_idx ON page_views (seen_at DESC);
CREATE INDEX IF NOT EXISTS page_views_session_idx ON page_views (session_id, seen_at);
CREATE INDEX IF NOT EXISTS page_views_path_idx ON page_views (path, seen_at DESC);

CREATE TABLE IF NOT EXISTS page_events (
  id BIGSERIAL PRIMARY KEY,
  session_id TEXT NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS page_events_seen_idx ON page_events (seen_at DESC);
CREATE INDEX IF NOT EXISTS page_events_name_idx ON page_events (name, seen_at DESC);

ALTER TABLE page_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE page_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE page_views FROM anon, authenticated;
REVOKE ALL ON TABLE page_events FROM anon, authenticated;
REVOKE ALL ON SEQUENCE page_events_id_seq FROM anon, authenticated;
