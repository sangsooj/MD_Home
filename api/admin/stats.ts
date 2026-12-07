import type { VercelRequest, VercelResponse } from "../../lib/vercel.js";
import { getSql } from "../../lib/db.js";
import { isAuthorized, queryValue, sendError, setApiHeaders } from "../../lib/http.js";
import { ensureStatsSchema } from "../../lib/track.js";

const RANGES: Record<string, number> = { day: 1, week: 7, month: 30, quarter: 90 };

export default async function handler(request: VercelRequest, response: VercelResponse) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return sendError(response, 405, "지원하지 않는 요청 방식입니다.");
  }
  if (!isAuthorized(request)) return sendError(response, 401, "로그인이 필요합니다.");

  try {
    await ensureStatsSchema();
    const sql = getSql();

    const key = queryValue(request.query.range) || "month";
    const days = RANGES[key] ?? 30;
    const since = `${days} days`;

    // 서울 시각 기준으로 묶는다.
    const [totals] = await sql`
      SELECT
        COUNT(*)::int                           AS views,
        COUNT(DISTINCT session_id)::int         AS sessions,
        COUNT(DISTINCT visitor)::int            AS visitors,
        COALESCE(ROUND(AVG(dwell_ms) / 1000.0)::int, 0)  AS dwell_sec,
        COALESCE(ROUND(AVG(max_scroll))::int, 0)         AS scroll_pct,
        COUNT(*) FILTER (WHERE is_returning)::int        AS returning_views
      FROM page_views
      WHERE seen_at >= NOW() - ${since}::interval
    `;

    const daily = await sql`
      SELECT (seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_day,
             COUNT(*)::int AS views,
             COUNT(DISTINCT session_id)::int AS sessions
      FROM page_views
      WHERE seen_at >= NOW() - ${since}::interval
      GROUP BY 1 ORDER BY 1
    `;

    const weekly = await sql`
      SELECT date_trunc('week', seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_week,
             COUNT(*)::int AS views,
             COUNT(DISTINCT session_id)::int AS sessions
      FROM page_views
      WHERE seen_at >= NOW() - '12 weeks'::interval
      GROUP BY 1 ORDER BY 1
    `;

    const monthly = await sql`
      SELECT date_trunc('month', seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_month,
             COUNT(*)::int AS views,
             COUNT(DISTINCT session_id)::int AS sessions
      FROM page_views
      WHERE seen_at >= NOW() - '12 months'::interval
      GROUP BY 1 ORDER BY 1
    `;

    const devices = await sql`
      SELECT device AS name, COUNT(DISTINCT session_id)::int AS sessions, COUNT(*)::int AS views
      FROM page_views WHERE seen_at >= NOW() - ${since}::interval
      GROUP BY 1 ORDER BY sessions DESC
    `;

    const browsers = await sql`
      SELECT browser AS name, os, COUNT(DISTINCT session_id)::int AS sessions
      FROM page_views WHERE seen_at >= NOW() - ${since}::interval
      GROUP BY 1, 2 ORDER BY sessions DESC LIMIT 12
    `;

    const sources = await sql`
      SELECT referrer_kind AS kind,
             COALESCE(NULLIF(referrer_host, ''), '-') AS host,
             COUNT(DISTINCT session_id)::int AS sessions
      FROM page_views
      WHERE seen_at >= NOW() - ${since}::interval AND referrer_kind <> '내부'
      GROUP BY 1, 2 ORDER BY sessions DESC LIMIT 15
    `;

    const pages = await sql`
      SELECT path,
             COUNT(*)::int AS views,
             COUNT(DISTINCT session_id)::int AS sessions,
             COALESCE(ROUND(AVG(dwell_ms) / 1000.0)::int, 0) AS dwell_sec,
             COALESCE(ROUND(AVG(max_scroll))::int, 0) AS scroll_pct
      FROM page_views WHERE seen_at >= NOW() - ${since}::interval
      GROUP BY 1 ORDER BY views DESC LIMIT 20
    `;

    const entries = await sql`
      SELECT entry_path AS path, COUNT(DISTINCT session_id)::int AS sessions
      FROM page_views
      WHERE seen_at >= NOW() - ${since}::interval AND entry_path <> ''
      GROUP BY 1 ORDER BY sessions DESC LIMIT 12
    `;

    // 어느 메뉴를 어떤 길로 들어갔는지
    const paths = await sql`
      SELECT from_path, path AS to_path, COUNT(*)::int AS moves
      FROM page_views
      WHERE seen_at >= NOW() - ${since}::interval AND from_path <> '' AND from_path <> path
      GROUP BY 1, 2 ORDER BY moves DESC LIMIT 25
    `;

    const events = await sql`
      SELECT name, COALESCE(NULLIF(label, ''), '-') AS label, COUNT(*)::int AS hits
      FROM page_events WHERE seen_at >= NOW() - ${since}::interval
      GROUP BY 1, 2 ORDER BY hits DESC LIMIT 15
    `;

    const hours = await sql`
      SELECT EXTRACT(HOUR FROM seen_at AT TIME ZONE 'Asia/Seoul')::int AS hour,
             COUNT(*)::int AS views
      FROM page_views WHERE seen_at >= NOW() - ${since}::interval
      GROUP BY 1 ORDER BY 1
    `;

    // 오래된 낱건은 치운다. 묶음 통계는 위에서 그때그때 센다.
    await sql`DELETE FROM page_views WHERE seen_at < NOW() - '400 days'::interval`;
    await sql`DELETE FROM page_events WHERE seen_at < NOW() - '400 days'::interval`;

    setApiHeaders(response);
    return response.status(200).json({
      ok: true, range: key, days,
      totals, daily, weekly, monthly,
      devices, browsers, sources, pages, entries, paths, events, hours,
    });
  } catch (error) {
    console.error(error);
    return sendError(response, 500, "통계를 불러오지 못했습니다.");
  }
}
