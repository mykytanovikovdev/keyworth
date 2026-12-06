import type { Context } from "hono";
import { START_KINDS, type StartJson } from "../../shared/schemas/start.ts";
import type { AppEnv } from "../env.ts";
import { readDeviceSlot, readKeys } from "./keys.ts";
import { readFirstPages } from "./vault.ts";

/*
 * `GET /api/start`: the app's first request, in place of the session, the
 * keys and this device's half one after another, and of the first pages after
 * the passphrase. Signed out, it says so (200, `session: null`) as the
 * session route of the auth library does, so the page goes to sign-in.
 *
 * It reads the session as that route does, and passes on the cookie the
 * library sets when it extends a session: the browser no longer asks the
 * session route, and a session in use must not run out. Every query after it
 * is the user's own, as the routes it stands for (`readKeys`,
 * `readDeviceSlot`, `readFirstPages`); one after another, on one connection.
 */

export async function start(c: Context<AppEnv>) {
  const { headers, response: session } = await c
    .get("auth")
    .api.getSession({ headers: c.req.raw.headers, returnHeaders: true });
  for (const cookie of headers.getSetCookie()) {
    c.header("set-cookie", cookie, { append: true });
  }
  if (!session) return c.json<StartJson>({ session: null });

  const { id, name, email } = session.user;
  c.set("user", { id, name, email });
  c.set("session", {
    id: session.session.id,
    createdAt: session.session.createdAt,
  });
  const db = c.get("db");
  const keys = await readKeys(db, id);
  return c.json<StartJson>({
    session: { user: { id, name, email } },
    keys,
    device: keys ? await readDeviceSlot(c) : null,
    vault: keys ? await readFirstPages(db, id, START_KINDS) : null,
  });
}
