import type { FastifyInstance } from 'fastify';

/**
 * The content security policy (task F29): a second wall behind the cleaner of formatted text. A page
 * of the site runs, styles and loads only what the built web app itself is made of, so a script that
 * got into a text anyway would neither run nor send anything anywhere.
 * - Scripts and styles: files of the site only. No inline script (the theme script is `/theme.js`),
 *   no `eval`, no style element added by a script (the editor's styles are a file, `editor.css`).
 *   React's `style` property is set through the DOM and is no inline style, so it needs nothing here.
 * - Pictures: the site's own routes; `data:` for the background drawn in index.css; `blob:` for the
 *   previews of pictures before they are uploaded (the request page).
 * - Calls: the site's own address, which also covers its WebSocket `/api/live`.
 * - No frames, no plugins, no other base address, forms sent to the site only, and the site is never
 *   shown inside a frame of any page.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

// Headers every answer of the server carries (task F6). They cost nothing and close three doors:
// a browser never guesses the type of a file, the site is never shown inside a frame of another
// site, and the address of a page (an invite link, an entry) is not sent on to other sites.
// "Always HTTPS" (Strict-Transport-Security) is sent by Caddy, which holds the certificates (deploy/Caddyfile).
export const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
  'content-security-policy': CONTENT_SECURITY_POLICY,
};

export function registerSecurityHeaders(app: FastifyInstance) {
  app.addHook('onSend', async (_req, reply) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) if (!reply.hasHeader(name)) reply.header(name, value);
  });
}
