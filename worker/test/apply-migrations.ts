import { applyD1Migrations, env } from 'cloudflare:test';
import { beforeEach } from 'vitest';

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Every test starts from an empty log.
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM visitor_marks').run();
});
