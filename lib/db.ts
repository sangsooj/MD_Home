import postgres, { type Sql } from "postgres";

let sqlClient: Sql | undefined;
let schemaReady: Promise<void> | undefined;

export function getSql(): Sql {
  const connectionString =
    process.env.SUPABASE_DATABASE_URL ??
    process.env.POSTGRES_URL ??
    process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("SUPABASE_DATABASE_URL 환경변수가 설정되지 않았습니다.");
  }

  if (!sqlClient) {
    sqlClient = postgres(connectionString, {
      prepare: false,
      max: 1,
      idle_timeout: 20,
      connect_timeout: 15,
      ssl: "require",
    });
  }
  return sqlClient;
}

export async function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const sql = getSql();
      await sql`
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
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS board_posts_public_list_idx
        ON board_posts (category, is_published, published_at DESC)
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS board_post_assets (
          id BIGSERIAL PRIMARY KEY,
          post_id BIGINT NOT NULL REFERENCES board_posts(id) ON DELETE CASCADE,
          source_url TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          content BYTEA NOT NULL,
          content_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT board_post_assets_post_source_key UNIQUE (post_id, source_url)
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS board_post_assets_post_idx
        ON board_post_assets (post_id)
      `;
      await sql`ALTER TABLE board_posts ENABLE ROW LEVEL SECURITY`;
      await sql`ALTER TABLE board_post_assets ENABLE ROW LEVEL SECURITY`;
      await sql`REVOKE ALL ON TABLE board_posts FROM anon, authenticated`;
      await sql`REVOKE ALL ON TABLE board_post_assets FROM anon, authenticated`;
      await sql`REVOKE ALL ON SEQUENCE board_posts_id_seq FROM anon, authenticated`;
      await sql`REVOKE ALL ON SEQUENCE board_post_assets_id_seq FROM anon, authenticated`;

      // ── 홈페이지 인입 통계 ───────────────────────────────
      await sql`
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
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS page_views_seen_idx ON page_views (seen_at DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS page_views_session_idx ON page_views (session_id, seen_at)`;
      await sql`CREATE INDEX IF NOT EXISTS page_views_path_idx ON page_views (path, seen_at DESC)`;
      await sql`
        CREATE TABLE IF NOT EXISTS page_events (
          id BIGSERIAL PRIMARY KEY,
          session_id TEXT NOT NULL,
          seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          path TEXT NOT NULL,
          name TEXT NOT NULL,
          label TEXT NOT NULL DEFAULT ''
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS page_events_seen_idx ON page_events (seen_at DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS page_events_name_idx ON page_events (name, seen_at DESC)`;
      await sql`ALTER TABLE page_views ENABLE ROW LEVEL SECURITY`;
      await sql`ALTER TABLE page_events ENABLE ROW LEVEL SECURITY`;
      await sql`REVOKE ALL ON TABLE page_views FROM anon, authenticated`;
      await sql`REVOKE ALL ON TABLE page_events FROM anon, authenticated`;
      await sql`REVOKE ALL ON SEQUENCE page_events_id_seq FROM anon, authenticated`;
    })().catch((error) => {
      schemaReady = undefined;
      throw error;
    });
  }

  return schemaReady;
}
