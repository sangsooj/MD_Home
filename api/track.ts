import type { VercelRequest, VercelResponse } from "../lib/vercel.js";
import { getSql } from "../lib/db.js";
import { sendError, setApiHeaders } from "../lib/http.js";
import { countryOf, readAgent, readSource, trimPath, trimText, visitorHash } from "../lib/track.js";

/** 사이트를 보는 사람 누구나 부른다. 로그인은 없고, 받는 값은 전부 자른다. */
export default async function handler(request: VercelRequest, response: VercelResponse) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return sendError(response, 405, "지원하지 않는 요청 방식입니다.");
  }

  // 답은 늘 짧게 돌려준다. 통계가 사이트를 느리게 만들면 안 된다.
  const ok = () => { setApiHeaders(response); response.status(204).end(); };

  try {
    const body = (typeof request.body === "string" ? JSON.parse(request.body) : request.body) ?? {};
    const kind = trimText(body.kind, 10);
    const viewId = trimText(body.viewId, 40);
    const sessionId = trimText(body.sessionId, 40);
    if (!viewId || !sessionId) return ok();

    const sql = getSql();

    if (kind === "leave") {
      const dwell = Math.max(0, Math.min(3_600_000, Number(body.dwellMs) || 0));
      const scroll = Math.max(0, Math.min(100, Number(body.maxScroll) || 0));
      await sql`
        UPDATE page_views
        SET dwell_ms = ${dwell}, max_scroll = ${scroll}
        WHERE view_id = ${viewId}
      `;
      return ok();
    }

    if (kind === "event") {
      const name = trimText(body.name, 40);
      if (!name) return ok();
      await sql`
        INSERT INTO page_events (session_id, path, name, label)
        VALUES (${sessionId}, ${trimPath(body.path)}, ${name}, ${trimText(body.label, 120)})
      `;
      return ok();
    }

    const userAgent = String(request.headers["user-agent"] ?? "");
    const agent = readAgent(userAgent);
    const source = readSource(trimText(body.referrer, 500), agent.browser);
    const screen = Number(body.screenW);

    await sql`
      INSERT INTO page_views (
        view_id, session_id, visitor, path, page_title,
        entry_path, from_path, referrer_host, referrer_kind,
        utm_source, utm_medium, utm_campaign,
        device, os, browser, screen_w, country, is_returning
      ) VALUES (
        ${viewId}, ${sessionId}, ${visitorHash(request)},
        ${trimPath(body.path) || "/"}, ${trimText(body.title, 160)},
        ${trimPath(body.entryPath)}, ${trimPath(body.fromPath)},
        ${source.host}, ${source.kind},
        ${trimText(body.utmSource, 60)}, ${trimText(body.utmMedium, 60)}, ${trimText(body.utmCampaign, 60)},
        ${agent.device}, ${agent.os}, ${agent.browser},
        ${Number.isFinite(screen) ? Math.round(screen) : null}, ${countryOf(request)},
        ${Boolean(body.returning)}
      )
      ON CONFLICT (view_id) DO NOTHING
    `;
    return ok();
  } catch (error) {
    // 표를 만드는 일은 여기서 하지 않는다. 쪽을 열 때마다 불리는 자리라,
    // 여러 함수가 한꺼번에 DDL 을 돌리면 서로 잠금을 기다리다 연결이 말라붙는다.
    // 표가 없으면(42P01) 조용히 넘어가고, 표는 db/schema.sql 로 한 번만 만든다.
    if ((error as { code?: string })?.code !== "42P01") console.error(error);
    // 수집이 실패해도 사람에게는 아무 일 없어야 한다.
    setApiHeaders(response);
    return response.status(204).end();
  }
}
