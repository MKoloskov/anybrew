import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// API_PORT is set by `npm run dev:copy`, which runs a branch on a copy of the data on its own ports.
const api = `http://127.0.0.1:${process.env.API_PORT ?? 3001}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // The live updates are a WebSocket (task D1); its entry stands before '/api', which would take it as a plain request.
    proxy: { '/trpc': api, '/api/live': { target: api, ws: true }, '/api': api },
  },
});
