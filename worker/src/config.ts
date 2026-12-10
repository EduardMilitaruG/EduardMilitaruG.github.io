// Kept apart from index.ts: a Worker's main module may only export handlers.
export const LANGS = ['en', 'es', 'ro'] as const;
export const RATE_LIMIT = 30;
export const MAX_BODY = 256;
