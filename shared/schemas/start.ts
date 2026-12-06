import type { DeviceJson, KeysJson } from "./keys.ts";
import type { RecordKind, VaultPageJson } from "./vault.ts";

/*
 * `GET /api/start`: what the app needs before and right after unlocking, in
 * one request instead of three in a row and a wave after the passphrase. The
 * session's user; the wrapped keys and this device's half of "Remember this
 * device"; the first page of each kind the first screens read. Everything past
 * the user is encrypted: the server sends what it would send anyway, earlier.
 */

/** The kinds the first screens read: the portfolio, its settings, the chats' list. */
export const START_KINDS = [
  "transaction",
  "settings",
  "conversation",
] as const satisfies readonly RecordKind[];

export type StartKind = (typeof START_KINDS)[number];

/** The session's user: all the app reads of the session. */
export interface SessionJson {
  user: { id: string; name: string; email: string };
}

export type StartJson =
  | { session: null }
  | {
      session: SessionJson;
      keys: KeysJson["keys"];
      /** null without keys, or without a remembered device. */
      device: DeviceJson["slot"];
      /** null without keys: there is nothing to read yet. */
      vault: Record<StartKind, VaultPageJson> | null;
    };
