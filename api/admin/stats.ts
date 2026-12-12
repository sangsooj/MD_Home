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

    // 표가 있는지 먼저 한 번만 묻는다. 없는 표에 묻기 시작하면
    // 첫 질문에서 걸려 뒤가 엉킨다.
    const [probe] = await sql`
      SELECT to_regclass('public.page_views') IS NOT NULL
         AND to_regclass('public.page_events') IS NOT NULL AS ready
    `;
    if (!probe?.ready) {
      setApiHeaders(response);
      return response.status(200).json({ ok: true, needsSetup: true });
    }

    // 한 묶음으로 보내면 빠르지만, 그중 하나라도 어긋나는 순간 PostgreSQL 이
    // 나머지를 버리고, 연결은 ClientRead 로 멈춘 채 트랜잭션을 붙잡는다.
    // 그래서 한 번에 하나씩 묻는다. 표가 작아 왕복이 늘어도 1초 안쪽이다.
    // 시각은 서울 기준으로 묶는다.
    const totals = await sql`
        SELECT COUNT(*)::int AS views,
               COUNT(DISTINCT session_id)::int AS sessions,
               COUNT(DISTINCT visitor)::int AS visitors,
               COALESCE(ROUND(AVG(dwell_ms) / 1000.0)::int, 0) AS dwell_sec,
               COALESCE(ROUND(AVG(max_scroll))::int, 0) AS scroll_pct,
               COUNT(*) FILTER (WHERE is_returning)::int AS returning_views
        FROM page_views WHERE seen_at >= NOW() - ${since}::interval
      `;
    const daily = await sql`
        SELECT (seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_day,
               COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions
        FROM page_views WHERE seen_at >= NOW() - ${since}::interval
        GROUP BY 1 ORDER BY 1
      `;
    const weekly = await sql`
        SELECT date_trunc('week', seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_week,
               COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions
        FROM page_views WHERE seen_at >= NOW() - '12 weeks'::interval
        GROUP BY 1 ORDER BY 1
      `;
    const monthly = await sql`
        SELECT date_trunc('month', seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_month,
               COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions
        FROM page_views WHERE seen_at >= NOW() - '12 months'::interval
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
        SELECT referrer_kind AS kind, COALESCE(NULLIF(referrer_host, ''), '-') AS host,
               COUNT(DISTINCT session_id)::int AS sessions
        FROM page_views
        WHERE seen_at >= NOW() - ${since}::interval AND referrer_kind <> '내부'
        GROUP BY 1, 2 ORDER BY sessions DESC LIMIT 15
      `;
    const pages = await sql`
        SELECT path, COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions,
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

    setApiHeaders(response);
    return response.status(200).json({
      ok: true, range: key, days,
      totals: totals[0] ?? {},
      daily, weekly, monthly,
      devices, browsers, sources, pages, entries, paths, events, hours,
    });
  } catch (error) {
    // 표를 아직 만들지 않았으면 그렇게 알려 준다. 여기서 만들지는 않는다.
    if ((error as { code?: string })?.code === "42P01") {
      setApiHeaders(response);
      return response.status(200).json({ ok: true, needsSetup: true });
    }
    console.error(error);
    return sendError(response, 500, "통계를 불러오지 못했습니다.");
  }
}
