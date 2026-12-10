/*
 * Visitor log API.
 *   GET  /marks             -> 200 { total }
 *   POST /marks { lang }    -> 201 { total }   lang is 'en' | 'es' | 'ro'
 * A site-wide flood guard allows at most RATE_LIMIT marks per minute (429 past that).
 * The 3-marks-per-day limit per visitor lives in the browser, as it did on Supabase.
 */
export interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS: string;
}

import { LANGS, MAX_BODY, RATE_LIMIT } from './config';

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin');
  const allowed = env.ALLOWED_ORIGINS.split(',').map((o) => o.trim());
  if (!origin || !allowed.includes(origin)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body: unknown, status: number, cors: Record<string, string>, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors, ...extra },
  });
}

async function total(env: Env): Promise<number> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM visitor_marks').first<{ n: number }>();
  return row?.n ?? 0;
}

async function readLang(req: Request): Promise<string | null> {
  if (!(req.headers.get('Content-Type') ?? '').includes('application/json')) return null;
  const text = await req.text();
  if (text.length > MAX_BODY) return null;
  try {
    const body = JSON.parse(text) as { lang?: unknown };
    return typeof body?.lang === 'string' && (LANGS as readonly string[]).includes(body.lang) ? body.lang : null;
  } catch {
    return null;
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(req, env);
    const { pathname } = new URL(req.url);

    if (pathname !== '/marks') return json({ error: 'not_found' }, 404, cors);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method === 'GET') return json({ total: await total(env) }, 200, cors);
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors, { Allow: 'GET, POST, OPTIONS' });

    // A browser on a site that is not allowed must not be able to add marks.
    if (req.headers.get('Origin') && !cors['Access-Control-Allow-Origin']) return json({ error: 'forbidden_origin' }, 403, cors);

    const lang = await readLang(req);
    if (!lang) return json({ error: 'invalid_lang', allowed: LANGS }, 400, cors);

    // Insert only while fewer than RATE_LIMIT marks exist from the last minute: one atomic statement.
    const result = await env.DB.prepare(
      `INSERT INTO visitor_marks (lang)
       SELECT ?1 WHERE (SELECT COUNT(*) FROM visitor_marks
                        WHERE created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-60 seconds')) < ?2`,
    ).bind(lang, RATE_LIMIT).run();

    if (result.meta.changes === 0) return json({ error: 'rate_limited' }, 429, cors, { 'Retry-After': '60' });
    return json({ total: await total(env) }, 201, cors);
  },
} satisfies ExportedHandler<Env>;
