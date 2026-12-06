import type { DeviceJson, KeysJson } from "../../shared/schemas/keys.ts";
import type { StartJson } from "../../shared/schemas/start.ts";
import type { VaultPageJson } from "../../shared/schemas/vault.ts";

/*
 * What the app's first request (`GET /api/start`) brought besides the
 * session: the wrapped keys, this device's half and the first pages, held
 * until the vault asks for them (api.ts). Each is given once, and only within
 * a few minutes: after that, or the second time, the vault asks the server as
 * before. Nothing here is a secret: the keys are wrapped and the records
 * encrypted, as they would arrive a moment later from their own routes.
 */

/** How long what came at the start stands for asking again. */
export const START_FRESH_MS = 5 * 60 * 1000;

interface Held {
  at: number;
  keys?: KeysJson["keys"];
  device?: DeviceJson["slot"];
  pages: Map<string, VaultPageJson>;
}

let held: Held | null = null;

/** Keeps what the start brought; a signed-out start drops anything held. */
export function holdStart(answer: StartJson, now = Date.now()): void {
  held = answer.session
    ? {
        at: now,
        keys: answer.keys,
        device: answer.device,
        pages: new Map(Object.entries(answer.vault ?? {})),
      }
    : null;
}

function current(now: number): Held | null {
  if (held && now - held.at > START_FRESH_MS) held = null;
  return held;
}

/** The keys as the start brought them, once; undefined: ask the server. */
export function takeKeys(
  now = Date.now(),
): { keys: KeysJson["keys"] } | undefined {
  const start = current(now);
  if (!start || !("keys" in start)) return undefined;
  const { keys } = start;
  delete start.keys;
  return { keys: keys ?? null };
}

/** This device's half as the start brought it, once; undefined: ask the server. */
export function takeDevice(
  now = Date.now(),
): { slot: DeviceJson["slot"] } | undefined {
  const start = current(now);
  if (!start || !("device" in start)) return undefined;
  const { device } = start;
  delete start.device;
  return { slot: device ?? null };
}

/** A kind's first page as the start brought it, once; undefined: ask the server. */
export function takePage(
  kind: string,
  now = Date.now(),
): VaultPageJson | undefined {
  const pages = current(now)?.pages;
  const page = pages?.get(kind);
  pages?.delete(kind);
  return page;
}
