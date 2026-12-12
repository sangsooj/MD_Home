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

    // 표가 있는지 먼저 한 번만 묻는다.
    // 아래 질문들은 한 묶음으로 나가는데, 그중 하나라도 없는 표를 건드리면
    // 연결이 그 자리에서 멈춰 나머지 답이 영영 오지 않는다.
    const [probe] = await sql`
      SELECT to_regclass('public.page_views') IS NOT NULL
         AND to_regclass('public.page_events') IS NOT NULL AS ready
    `;
    if (!probe?.ready) {
      setApiHeaders(response);
      return response.status(200).json({ ok: true, needsSetup: true });
    }

    // 열다섯 번 줄줄이 물으면 왕복마다 시간이 쌓여 함수가 시간을 넘긴다.
    // 한꺼번에 보내 한 번의 왕복으로 받는다. 시각은 서울 기준으로 묶는다.
    const [
      totals, daily, weekly, monthly,
      devices, browsers, sources, pages, entries, paths, events, hours,
    ] = await Promise.all([
      sql`
        SELECT COUNT(*)::int AS views,
               COUNT(DISTINCT session_id)::int AS sessions,
               COUNT(DISTINCT visitor)::int AS visitors,
               COALESCE(ROUND(AVG(dwell_ms) / 1000.0)::int, 0) AS dwell_sec,
               COALESCE(ROUND(AVG(max_scroll))::int, 0) AS scroll_pct,
               COUNT(*) FILTER (WHERE is_returning)::int AS returning_views
        FROM page_views WHERE seen_at >= NOW() - ${since}::interval
      `,
      sql`
        SELECT (seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_day,
               COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions
        FROM page_views WHERE seen_at >= NOW() - ${since}::interval
        GROUP BY 1 ORDER BY 1
      `,
      sql`
        SELECT date_trunc('week', seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_week,
               COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions
        FROM page_views WHERE seen_at >= NOW() - '12 weeks'::interval
        GROUP BY 1 ORDER BY 1
      `,
      sql`
        SELECT date_trunc('month', seen_at AT TIME ZONE 'Asia/Seoul')::date AS on_month,
               COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions
        FROM page_views WHERE seen_at >= NOW() - '12 months'::interval
        GROUP BY 1 ORDER BY 1
      `,
      sql`
        SELECT device AS name, COUNT(DISTINCT session_id)::int AS sessions, COUNT(*)::int AS views
        FROM page_views WHERE seen_at >= NOW() - ${since}::interval
        GROUP BY 1 ORDER BY sessions DESC
      `,
      sql`
        SELECT browser AS name, os, COUNT(DISTINCT session_id)::int AS sessions
        FROM page_views WHERE seen_at >= NOW() - ${since}::interval
        GROUP BY 1, 2 ORDER BY sessions DESC LIMIT 12
      `,
      sql`
        SELECT referrer_kind AS kind, COALESCE(NULLIF(referrer_host, ''), '-') AS host,
               COUNT(DISTINCT session_id)::int AS sessions
        FROM page_views
        WHERE seen_at >= NOW() - ${since}::interval AND referrer_kind <> '내부'
        GROUP BY 1, 2 ORDER BY sessions DESC LIMIT 15
      `,
      sql`
        SELECT path, COUNT(*)::int AS views, COUNT(DISTINCT session_id)::int AS sessions,
               COALESCE(ROUND(AVG(dwell_ms) / 1000.0)::int, 0) AS dwell_sec,
               COALESCE(ROUND(AVG(max_scroll))::int, 0) AS scroll_pct
        FROM page_views WHERE seen_at >= NOW() - ${since}::interval
        GROUP BY 1 ORDER BY views DESC LIMIT 20
      `,
      sql`
        SELECT entry_path AS path, COUNT(DISTINCT session_id)::int AS sessions
        FROM page_views
        WHERE seen_at >= NOW() - ${since}::interval AND entry_path <> ''
        GROUP BY 1 ORDER BY sessions DESC LIMIT 12
      `,
      sql`
        SELECT from_path, path AS to_path, COUNT(*)::int AS moves
        FROM page_views
        WHERE seen_at >= NOW() - ${since}::interval AND from_path <> '' AND from_path <> path
        GROUP BY 1, 2 ORDER BY moves DESC LIMIT 25
      `,
      sql`
        SELECT name, COALESCE(NULLIF(label, ''), '-') AS label, COUNT(*)::int AS hits
        FROM page_events WHERE seen_at >= NOW() - ${since}::interval
        GROUP BY 1, 2 ORDER BY hits DESC LIMIT 15
      `,
      sql`
        SELECT EXTRACT(HOUR FROM seen_at AT TIME ZONE 'Asia/Seoul')::int AS hour,
               COUNT(*)::int AS views
        FROM page_views WHERE seen_at >= NOW() - ${since}::interval
        GROUP BY 1 ORDER BY 1
      `,
    ]);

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
