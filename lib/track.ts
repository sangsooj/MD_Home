import { createHmac } from "node:crypto";
import type { VercelRequest } from "./vercel.js";
import { getSql } from "./db.js";

/** 하루가 지나면 같은 사람인지 알 수 없도록, 날마다 바뀌는 소금을 쓴다. */
function dailySalt(): string {
  const secret = process.env.ADMIN_TOKEN ?? process.env.CRON_SECRET ?? "mathdoing";
  const day = new Date().toISOString().slice(0, 10);
  return createHmac("sha256", secret).update(day).digest("hex");
}

/** 원본 IP 는 저장하지 않는다. 해시만 남긴다. */
export function visitorHash(request: VercelRequest): string {
  const forwarded = String(request.headers["x-forwarded-for"] ?? "");
  const ip = forwarded.split(",")[0]?.trim() || "";
  const agent = String(request.headers["user-agent"] ?? "");
  return createHmac("sha256", dailySalt()).update(ip + "|" + agent).digest("hex").slice(0, 24);
}

export function countryOf(request: VercelRequest): string {
  const value = request.headers["x-vercel-ip-country"];
  return String(Array.isArray(value) ? value[0] ?? "" : value ?? "").slice(0, 2);
}

export type Agent = { device: string; os: string; browser: string };

export function readAgent(userAgent: string): Agent {
  const ua = userAgent || "";
  const lower = ua.toLowerCase();

  const isTablet = /ipad|tablet|playbook|silk/.test(lower)
    || (/android/.test(lower) && !/mobile/.test(lower));
  const isMobile = !isTablet && /iphone|ipod|android|mobile|windows phone/.test(lower);
  const device = isTablet ? "tablet" : isMobile ? "mobile" : "pc";

  let os = "기타";
  if (/iphone|ipad|ipod/.test(lower)) os = "iOS";
  else if (/android/.test(lower)) os = "Android";
  else if (/windows nt/.test(lower)) os = "Windows";
  else if (/mac os x/.test(lower)) os = "macOS";
  else if (/linux/.test(lower)) os = "Linux";

  // 인앱 브라우저를 먼저 가려낸다. 겉으로는 사파리·크롬처럼 보이기 때문이다.
  let browser = "기타";
  if (/kakaotalk/.test(lower)) browser = "카카오톡";
  else if (/naver\(inapp|naver/.test(lower)) browser = "네이버앱";
  else if (/instagram/.test(lower)) browser = "인스타그램";
  else if (/fban|fbav|fb_iab/.test(lower)) browser = "페이스북";
  else if (/line\//.test(lower)) browser = "라인";
  else if (/edg\//.test(lower)) browser = "Edge";
  else if (/samsungbrowser/.test(lower)) browser = "삼성인터넷";
  else if (/whale/.test(lower)) browser = "웨일";
  else if (/firefox/.test(lower)) browser = "Firefox";
  else if (/chrome|crios/.test(lower)) browser = "Chrome";
  else if (/safari/.test(lower)) browser = "Safari";

  return { device, os, browser };
}

export type Source = { host: string; kind: string };

const SEARCH = /(^|\.)(google|bing|yahoo|duckduckgo|baidu|yandex)\./;
const SNS = /(^|\.)(facebook|instagram|threads|twitter|x|t|linkedin|youtube|tiktok)\.com$/;

/** 어디서 들어왔는지 한 낱말로 간추린다. */
export function readSource(referrer: string, browser: string): Source {
  if (browser === "카카오톡") return { host: "카카오톡", kind: "메신저" };
  if (browser === "인스타그램") return { host: "인스타그램", kind: "SNS" };
  if (browser === "페이스북") return { host: "페이스북", kind: "SNS" };
  if (browser === "라인") return { host: "라인", kind: "메신저" };

  if (!referrer) return { host: "", kind: "직접" };

  let host = "";
  try { host = new URL(referrer).hostname.replace(/^www\./, ""); } catch { return { host: "", kind: "직접" }; }
  if (!host) return { host: "", kind: "직접" };

  if (/(^|\.)mathdoing\.com$/.test(host)) return { host, kind: "내부" };
  if (/(^|\.)blog\.naver\.com$/.test(host)) return { host: "네이버 블로그", kind: "블로그" };
  if (/(^|\.)cafe\.naver\.com$/.test(host)) return { host: "네이버 카페", kind: "커뮤니티" };
  if (/(^|\.)(search\.)?naver\.com$/.test(host)) return { host: "네이버", kind: "검색" };
  if (/(^|\.)(search\.)?daum\.net$/.test(host)) return { host: "다음", kind: "검색" };
  if (SEARCH.test(host)) return { host: host.split(".")[0] ?? host, kind: "검색" };
  if (SNS.test(host)) return { host: host.replace(/\.com$/, ""), kind: "SNS" };
  if (/themosttimes/.test(host)) return { host: "더모스트타임즈", kind: "언론" };
  return { host, kind: "다른 사이트" };
}

export function trimText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, max);
}

/** 경로는 우리 사이트 안의 것만, 물음표 뒤는 떼고 받는다. */
export function trimPath(value: unknown): string {
  const raw = trimText(value, 300);
  if (!raw.startsWith("/")) return "";
  return raw.split("?")[0]?.split("#")[0]?.slice(0, 200) ?? "";
}

/**
 * 통계 표는 공지·관리자 쪽 ensureSchema 와 떼어 둔다.
 * 거기에 얹으면 로그인 한 번에 DDL 열두 개가 따라붙어 함수가 시간을 넘긴다.
 * 한 번의 왕복으로 끝내려고 여러 문장을 한꺼번에 보낸다.
 */
let statsReady: Promise<void> | undefined;

const STATS_DDL = `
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
DO $$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'page_views'::regclass) THEN
    ALTER TABLE page_views ENABLE ROW LEVEL SECURITY;
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'page_events'::regclass) THEN
    ALTER TABLE page_events ENABLE ROW LEVEL SECURITY;
  END IF;
END $$;
`;

export function ensureStatsSchema(): Promise<void> {
  if (!statsReady) {
    statsReady = getSql()
      .unsafe(STATS_DDL)
      .then(() => undefined)
      .catch((error) => {
        statsReady = undefined;
        throw error;
      });
  }
  return statsReady;
}
