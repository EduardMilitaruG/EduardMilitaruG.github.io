/*
 * Visitor log. The shared counter comes from, in order of preference:
 *   1. PUBLIC_LOG_API: the Cloudflare Worker in worker/ (GET/POST {api}/marks).
 *   2. PUBLIC_SUPABASE_URL + PUBLIC_SUPABASE_ANON_KEY: the `visitor_marks` table over Supabase REST.
 * Without either, or when the backend is unreachable, it falls back to a per-browser counter.
 * Each browser can add at most 3 marks per day.
 */
const MAX_PER_DAY = 3;

type Store = { day: string; mine: number; localTotal: number };
type Backend = { count(): Promise<number>; add(lang: string): Promise<void> };

const today = () => new Date().toISOString().slice(0, 10);

function load(): Store {
  try {
    const s = JSON.parse(localStorage.getItem('em-log') || '{}');
    return { day: s.day ?? today(), mine: s.day === today() ? s.mine ?? 0 : 0, localTotal: s.localTotal ?? 0 };
  } catch {
    return { day: today(), mine: 0, localTotal: 0 };
  }
}
function save(s: Store) {
  try { localStorage.setItem('em-log', JSON.stringify(s)); } catch { /* storage blocked */ }
}

async function ok(res: Response) {
  if (!res.ok) throw new Error(String(res.status));
  return res;
}

function workerBackend(api: string): Backend {
  const url = `${api.replace(/\/$/, '')}/marks`;
  return {
    count: async () => ((await (await ok(await fetch(url))).json()) as { total: number }).total,
    add: async (lang) => {
      await ok(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang }) }));
    },
  };
}

function supabaseBackend(url: string, key: string): Backend {
  const table = `${url}/rest/v1/visitor_marks`;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  return {
    count: async () => {
      const res = await ok(await fetch(`${table}?select=id`, { headers: { ...headers, Prefer: 'count=exact', Range: '0-0' } }));
      return Number((res.headers.get('content-range') || '*/0').split('/')[1]) || 0;
    },
    add: async (lang) => {
      await ok(await fetch(table, { method: 'POST', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify({ lang }) }));
    },
  };
}

export function initVisitorLog() {
  const root = document.querySelector<HTMLElement>('[data-log]');
  if (!root) return;
  const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const totalEl = $('[data-log-total]');
  const mineEl = $('[data-log-mine]');
  const msgEl = $('[data-log-msg]');
  const modeEl = $('[data-log-mode]');
  const stampEl = $('[data-log-stamp]');
  const btn = $<HTMLButtonElement>('[data-log-btn]');
  const { api, url, key, lang = 'en' } = root.dataset;
  const msg = (k: string) => root.dataset[`msg${k}`] ?? '';

  const backend: Backend | null = api ? workerBackend(api) : url && key ? supabaseBackend(url, key) : null;
  let online = Boolean(backend);
  let state = load();
  let total = 0;

  const pad = (n: number) => String(n).padStart(7, '0');

  const render = () => {
    totalEl.textContent = pad(total);
    mineEl.textContent = String(state.mine);
    btn.disabled = state.mine >= MAX_PER_DAY;
    modeEl.textContent = online ? msg('Live') : msg('Offline');
    stampEl.textContent = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  };

  const goOffline = () => { online = false; total = state.localTotal; render(); };

  async function fetchTotal() {
    if (!online || !backend) return goOffline();
    try {
      total = await backend.count();
      render();
    } catch {
      goOffline();
    }
  }

  async function clockIn() {
    if (state.mine >= MAX_PER_DAY) { msgEl.textContent = msg('Limit'); return; }
    btn.disabled = true;
    if (online && backend) {
      try {
        await backend.add(lang);
        total += 1;
      } catch {
        msgEl.textContent = msg('Error');
        render();
        return;
      }
    } else {
      state.localTotal += 1;
      total = state.localTotal;
    }
    state = { ...state, day: today(), mine: state.mine + 1 };
    save(state);
    msgEl.textContent = state.mine >= MAX_PER_DAY ? msg('Limit') : msg('Thanks');
    root.classList.remove('is-bump'); void root.offsetWidth; root.classList.add('is-bump');
    render();
  }

  btn.addEventListener('click', clockIn);
  render();
  fetchTotal();
}
