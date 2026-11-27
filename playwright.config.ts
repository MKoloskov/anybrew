import { defineConfig } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

// End-to-end tests run the real server against a throwaway database and the built web app.
const PORT = 3199;
// Each run gets its own folder, so it starts from first-run setup and its uploaded pictures stay
// out of the live uploads folder (the server keeps pictures in `uploads` next to the database).
const runsDir = path.resolve(import.meta.dirname, 'server/data/e2e');

// Playwright loads this file again in every worker. Only the first load picks the run folder and
// removes the folders of earlier runs; the workers inherit its name through the environment.
// Without that, a worker would delete the folder of the running server (Linux lets it remove
// open files) and every picture upload would fail.
if (!process.env.ANYBREW_E2E_RUN) {
  if (fs.existsSync(runsDir))
    for (const f of fs.readdirSync(runsDir)) {
      try {
        fs.rmSync(path.join(runsDir, f), { recursive: true });
      } catch {
        /* still held open by a running server */
      }
    }
  process.env.ANYBREW_E2E_RUN = `run-${Date.now()}`;
}
const dbFile = path.join(runsDir, process.env.ANYBREW_E2E_RUN, 'anybrew.db');

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: 'npm run build -w web && npm run start -w server',
    url: `http://127.0.0.1:${PORT}/trpc/auth.status`,
    env: { PORT: String(PORT), DB_FILE: dbFile },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
