import type { FastifyInstance } from 'fastify';

// Headers every answer of the server carries (task F6). They cost nothing and close three doors:
// a browser never guesses the type of a file, the site is never shown inside a frame of another
// site, and the address of a page (an invite link, an entry) is not sent on to other sites.
export const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
};

export function registerSecurityHeaders(app: FastifyInstance) {
  app.addHook('onSend', async (_req, reply) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) if (!reply.hasHeader(name)) reply.header(name, value);
  });
}
