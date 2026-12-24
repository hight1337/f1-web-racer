import { isCode } from '../src/net/proto';
import type { Room } from './room';

export { Room } from './room';

interface Env {
  ROOM: DurableObjectNamespace<Room>;
}

const refuse = (status: number, why: string) => new Response(why, { status });
/** other sites may not open rooms from their pages; programs without an origin are fine */
function sameSite(req: Request, host: string) {
  const from = req.headers.get('Origin');
  if (!from) return true;
  try {
    return new URL(from).host === host;
  } catch {
    return false;
  }
}

/** Only /api/* gets here, everything else is served as static files. */
export default {
  async fetch(req, env) {
    const url = new URL(req.url),
      code = /^\/api\/room\/([A-Z]{5})$/.exec(url.pathname)?.[1] ?? null;
    if (!isCode(code)) return refuse(404, 'Not found');
    if (req.headers.get('Upgrade') !== 'websocket') return refuse(426, 'Expected a WebSocket');
    if (!sameSite(req, url.host)) return refuse(403, 'Forbidden');
    return env.ROOM.get(env.ROOM.idFromName(code)).fetch(req);
  },
} satisfies ExportedHandler<Env>;
