import type { VercelRequest, VercelResponse } from "../../lib/vercel.js";
import { getSql } from "../../lib/db.js";
import { isAuthorized, queryValue, sendError, setApiHeaders } from "../../lib/http.js";

const RANGES: Record<string, number> = { day: 1, week: 7, month: 30, quarter: 90 };

export default async function handler(request: VercelRequest, response: VercelResponse) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return sendError(response, 405, "지원하지 않는 요청 방식입니다.");
  }
  if (!isAuthorized(request)) return sendError(response, 401, "로그인이 필요합니다.");

  try {
    const sql = getSql();
    const key = queryValue(request.query.range) || "month";
    const days = RANGES[key] ?? 30;
    const since = `${days} days`;

    // 표가 있는지 먼저 한 번만 묻는다. 없는 표에 물으면 아래가 통째로 실패한다.
    const [probe] = await sql`
      SELECT to_regclass('public.page_views') IS NOT NULL
         AND to_regclass('public.page_events') IS NOT NULL AS ready
    `;
    if (!probe?.ready) {
      setApiHeaders(response);
      return response.status(200).json({ ok: true, needsSetup: true });
    }

    // 열두 가지를 따로 물으면 왕복마다 1초씩 쌓인다. 하나의 질문으로 합쳐
    // 한 번만 다녀온다. 질문이 애초에 하나라 중간에 엉킬 자리가 없다.
    // 시각은 서울 기준으로 묶는다.
    const [row] = await sql`
      WITH v AS (
        SELECT session_id, visitor, seen_at, path, entry_path, from_path,
               referrer_host, referrer_kind, device, os, browser,
               is_returning, dwell_ms, max_scroll
        FROM page_views
        WHERE seen_at >= NOW() - ${since}::interval
      )
      SELECT
        (SELECT row_to_json(x) FROM (
          SELECT COUNT(*)::int AS views,
                 COUNT(DISTINCT session_id)::int AS sessions,
                 COUNT(DISTINCT visitor)::int AS visitors,
                 COALESCE(ROUND(AVG(dwell_ms) / 1000.0)::int, 0) AS dwell_sec,
                 COALESCE(ROUND(AVG(max_scroll))::int, 0) AS scroll_pct,
                 COUNT(*) FILTER (WHERE is_returning)::int AS returning_views
          FROM v) x) AS totals,

        (SELECT COALESCE(json_agg(x ORDER BY x.on_day), '[]'::json) FROM (
          SELECT (seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_day,
                 COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions
          FROM v GROUP BY 1) x) AS daily,

        (SELECT COALESCE(json_agg(x ORDER BY x.on_week), '[]'::json) FROM (
          SELECT date_trunc('week', seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_week,
                 COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions
          FROM page_views WHERE seen_at >= NOW() - '12 weeks'::interval
          GROUP BY 1) x) AS weekly,

        (SELECT COALESCE(json_agg(x ORDER BY x.on_month), '[]'::json) FROM (
          SELECT date_trunc('month', seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_month,
                 COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions
          FROM page_views WHERE seen_at >= NOW() - '12 months'::interval
          GROUP BY 1) x) AS monthly,

        (SELECT COALESCE(json_agg(x ORDER BY x.sessions DESC), '[]'::json) FROM (
          SELECT device AS name, COUNT(DISTINCT session_id)::int AS sessions,
                 COUNT(*)::int AS views
          FROM v GROUP BY 1) x) AS devices,

        (SELECT COALESCE(json_agg(x ORDER BY x.sessions DESC), '[]'::json) FROM (
          SELECT browser AS name, os, COUNT(DISTINCT session_id)::int AS sessions
          FROM v GROUP BY 1, 2 ORDER BY sessions DESC LIMIT 12) x) AS browsers,

        (SELECT COALESCE(json_agg(x ORDER BY x.sessions DESC), '[]'::json) FROM (
          SELECT referrer_kind AS kind, COALESCE(NULLIF(referrer_host, ''), '-') AS host,
                 COUNT(DISTINCT session_id)::int AS sessions
          FROM v WHERE referrer_kind <> '내부'
          GROUP BY 1, 2 ORDER BY sessions DESC LIMIT 15) x) AS sources,

        (SELECT COALESCE(json_agg(x ORDER BY x.views DESC), '[]'::json) FROM (
          SELECT path, COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions,
                 COALESCE(ROUND(AVG(dwell_ms) / 1000.0)::int, 0) AS dwell_sec,
                 COALESCE(ROUND(AVG(max_scroll))::int, 0) AS scroll_pct
          FROM v GROUP BY 1 ORDER BY views DESC LIMIT 20) x) AS pages,

        (SELECT COALESCE(json_agg(x ORDER BY x.sessions DESC), '[]'::json) FROM (
          SELECT entry_path AS path, COUNT(DISTINCT session_id)::int AS sessions
          FROM v WHERE entry_path <> ''
          GROUP BY 1 ORDER BY sessions DESC LIMIT 12) x) AS entries,

        (SELECT COALESCE(json_agg(x ORDER BY x.moves DESC), '[]'::json) FROM (
          SELECT from_path, path AS to_path, COUNT(*)::int AS moves
          FROM v WHERE from_path <> '' AND from_path <> path
          GROUP BY 1, 2 ORDER BY moves DESC LIMIT 25) x) AS paths,

        (SELECT COALESCE(json_agg(x ORDER BY x.hits DESC), '[]'::json) FROM (
          SELECT name, COALESCE(NULLIF(label, ''), '-') AS label, COUNT(*)::int AS hits
          FROM page_events WHERE seen_at >= NOW() - ${since}::interval
          GROUP BY 1, 2 ORDER BY hits DESC LIMIT 15) x) AS events,

        (SELECT COALESCE(json_agg(x ORDER BY x.hour), '[]'::json) FROM (
          SELECT EXTRACT(HOUR FROM seen_at AT TIME ZONE 'Asia/Seoul')::int AS hour,
                 COUNT(*)::int AS views
          FROM v GROUP BY 1) x) AS hours
    `;

    setApiHeaders(response);
    return response.status(200).json({
      ok: true, range: key, days,
      totals: row?.totals ?? {},
      daily: row?.daily ?? [],
      weekly: row?.weekly ?? [],
      monthly: row?.monthly ?? [],
      devices: row?.devices ?? [],
      browsers: row?.browsers ?? [],
      sources: row?.sources ?? [],
      pages: row?.pages ?? [],
      entries: row?.entries ?? [],
      paths: row?.paths ?? [],
      events: row?.events ?? [],
      hours: row?.hours ?? [],
    });
  } catch (error) {
    if ((error as { code?: string })?.code === "42P01") {
      setApiHeaders(response);
      return response.status(200).json({ ok: true, needsSetup: true });
    }
    console.error(error);
    return sendError(response, 500, "통계를 불러오지 못했습니다.");
  }
}
