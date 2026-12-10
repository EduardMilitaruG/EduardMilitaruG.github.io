import { env } from 'cloudflare:test';
import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { RATE_LIMIT } from '../src/config';
import * as main from '../src/index';

const SITE = 'https://eduardmilitarug.github.io';
const API = 'https://log.example/marks';

const get = (origin = SITE) => exports.default.fetch(API, { headers: { Origin: origin } });
const post = (body: unknown, origin: string | null = SITE, contentType = 'application/json') =>
  exports.default.fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': contentType, ...(origin ? { Origin: origin } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('GET /marks', () => {
  it('starts at zero and is never cached', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ total: 0 });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('allows the portfolio origin and local dev, not other sites', async () => {
    expect((await get()).headers.get('Access-Control-Allow-Origin')).toBe(SITE);
    expect((await get('http://localhost:5182')).headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5182');
    expect((await get('https://evil.example')).headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});

describe('POST /marks', () => {
  it('adds a mark per language and returns the new total', async () => {
    expect(await (await post({ lang: 'en' })).json()).toEqual({ total: 1 });
    const res = await post({ lang: 'ro' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ total: 2 });
    expect(await (await get()).json()).toEqual({ total: 2 });
  });

  it('stores only the language and a server timestamp', async () => {
    await post({ lang: 'es', id: 999, created_at: '1999-01-01' });
    const row = await env.DB.prepare('SELECT * FROM visitor_marks').first<Record<string, unknown>>();
    expect(Object.keys(row!).sort()).toEqual(['created_at', 'id', 'lang']);
    expect(row!.id).not.toBe(999);
    expect(String(row!.created_at)).not.toContain('1999');
  });

  it.each([
    ['unknown language', { lang: 'fr' }],
    ['missing language', {}],
    ['non-string language', { lang: 1 }],
    ['broken JSON', '{"lang":'],
    ['oversized body', { lang: 'en', pad: 'x'.repeat(500) }],
  ])('rejects %s with 400', async (_name, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(await (await get()).json()).toEqual({ total: 0 });
  });

  it('rejects a non-JSON content type', async () => {
    expect((await post({ lang: 'en' }, SITE, 'text/plain')).status).toBe(400);
  });

  it('refuses browsers on other sites', async () => {
    expect((await post({ lang: 'en' }, 'https://evil.example')).status).toBe(403);
  });

  it(`stops at ${RATE_LIMIT} marks a minute with 429`, async () => {
    for (let i = 0; i < RATE_LIMIT; i++) expect((await post({ lang: 'en' }, null)).status).toBe(201);
    const res = await post({ lang: 'en' }, null);
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(await (await get()).json()).toEqual({ total: RATE_LIMIT });
  });

  it('lets marks older than a minute fall out of the limit', async () => {
    const old = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes')";
    for (let i = 0; i < RATE_LIMIT; i++) await env.DB.prepare(`INSERT INTO visitor_marks (lang, created_at) VALUES ('en', ${old})`).run();
    expect((await post({ lang: 'en' })).status).toBe(201);
  });
});

describe('everything else', () => {
  it('main module exports only the handler (workerd refuses to start otherwise)', () => {
    expect(Object.keys(main)).toEqual(['default']);
  });

  it('answers CORS preflight', async () => {
    const res = await exports.default.fetch(API, { method: 'OPTIONS', headers: { Origin: SITE } });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST');
  });

  it('returns 405 for other methods and 404 for other paths', async () => {
    expect((await exports.default.fetch(API, { method: 'DELETE' })).status).toBe(405);
    expect((await exports.default.fetch('https://log.example/', {})).status).toBe(404);
  });
});
