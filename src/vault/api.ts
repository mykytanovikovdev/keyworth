import type {
  DeviceJson,
  DeviceSlotJson,
  KeySetupJson,
  KeysJson,
  PassphraseSlotJson,
  RecoverySlotJson,
} from "../../shared/schemas/keys.ts";
import type { MeJson } from "../../shared/schemas/me.ts";
import { takeDevice, takeKeys, takePage } from "./start.ts";
import type {
  DeleteGroup,
  RecordKind,
  VaultBatch,
  VaultPageJson,
  VaultRecordJson,
  VaultWrite,
} from "../../shared/schemas/vault.ts";

/*
 * The browser's side of /api/keys, /api/vault and /api/me. Same origin, so the
 * session cookie goes along and the browser adds the Origin header the server
 * checks on writes. Everything returned is untrusted: slots and envelopes are
 * validated by src/crypto before any cryptography touches them.
 */

/** A response other than 2xx, with the server's error code (`conflict`, `rate_limited`…). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** The whole error body: a 409 also names the stored `revision` or `iv`. */
  readonly body: Readonly<Record<string, unknown>>;
  /** Seconds to wait, from `Retry-After` on a 429. */
  readonly retryAfter: number | undefined;

  constructor(
    status: number,
    body: Record<string, unknown>,
    retryAfter?: number,
  ) {
    const code = typeof body.error === "string" ? body.error : "unknown";
    super(`The server answered ${String(status)} ${code}.`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.body = body;
    this.retryAfter = retryAfter;
  }
}

export interface VaultApi {
  me(): Promise<MeJson>;
  /** Both slots and the check value, or null before setup. */
  keys(): Promise<KeysJson["keys"]>;
  setUpKeys(body: KeySetupJson): Promise<void>;
  replacePassphrase(
    expectedIv: string,
    slot: PassphraseSlotJson,
  ): Promise<void>;
  replaceRecovery(expectedIv: string, slot: RecoverySlotJson): Promise<void>;
  rememberDevice(slot: DeviceSlotJson): Promise<void>;
  /** The device-wrapped key, or null when this session has none. */
  deviceSlot(): Promise<unknown>;
  forgetDevice(): Promise<void>;
  /** Every record of a kind: all the server's pages, oldest first. */
  records(kind: RecordKind): Promise<VaultRecordJson[]>;
  /** One record. Fails with ApiError 404 `not_found`. */
  record(id: string): Promise<VaultRecordJson>;
  /** Returns the record's new revision. */
  putRecord(id: string, write: VaultWrite): Promise<number>;
  /**
   * New records, written together: all of them or none. Fails with ApiError
   * 409 `conflict` when an id is taken, 413 `quota_exceeded`, 429 with
   * `retryAfter`.
   */
  createRecords(batch: VaultBatch): Promise<void>;
  /** Fails with ApiError 404 `not_found` when it is already gone. */
  deleteRecord(id: string): Promise<void>;
  /**
   * Several records of a group (transactions unless named) deleted at once, at
   * most VAULT_DELETE.maxIds; an id already gone is no error. Returns how many
   * went. With `leaving`, the request outlives a page that is going away.
   */
  deleteRecords(
    ids: readonly string[],
    options?: { of?: DeleteGroup; leaving?: boolean },
  ): Promise<number>;
  /** Every chat the user has, readable or not. Returns how many records went. */
  deleteAllChats(options?: { leaving?: boolean }): Promise<number>;
}

async function request(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  { leaving = false } = {},
): Promise<Response> {
  const response = await fetch(path, {
    method,
    ...(leaving && { keepalive: true }),
    headers: {
      accept: "application/json",
      ...(body !== undefined && { "content-type": "application/json" }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (response.ok) return response;
  let error: Record<string, unknown> = {};
  try {
    const parsed = (await response.json()) as unknown;
    if (parsed && typeof parsed === "object") {
      error = parsed as Record<string, unknown>;
    }
  } catch {
    // Not JSON (a proxy's error page, say): the status alone has to do.
  }
  const retryAfter = Number(response.headers.get("retry-after"));
  throw new ApiError(
    response.status,
    error,
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
  );
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

export const httpApi: VaultApi = {
  async me() {
    return json<MeJson>(await request("GET", "/api/me"));
  },
  async keys() {
    // The app's first request brought them: the first ask costs no trip.
    const started = takeKeys();
    if (started) return started.keys;
    return (await json<KeysJson>(await request("GET", "/api/keys"))).keys;
  },
  async setUpKeys(body) {
    await request("POST", "/api/keys", body);
  },
  async replacePassphrase(expectedIv, slot) {
    await request("PUT", "/api/keys/passphrase", { expectedIv, slot });
  },
  async replaceRecovery(expectedIv, slot) {
    await request("PUT", "/api/keys/recovery", { expectedIv, slot });
  },
  async rememberDevice(slot) {
    await request("POST", "/api/keys/device", slot);
  },
  async deviceSlot() {
    const started = takeDevice();
    if (started) return started.slot;
    return (await json<DeviceJson>(await request("GET", "/api/keys/device")))
      .slot;
  },
  async forgetDevice() {
    await request("DELETE", "/api/keys/device");
  },
  async records(kind) {
    const records: VaultRecordJson[] = [];
    let after: string | null = null;
    do {
      const params = new URLSearchParams({ kind });
      if (after) params.set("after", after);
      const page: VaultPageJson =
        (after === null ? takePage(kind) : undefined) ??
        (await json<VaultPageJson>(
          await request("GET", `/api/vault?${params.toString()}`),
        ));
      records.push(...page.records);
      // A server that repeats its cursor would keep this loop going forever.
      if (page.next !== null && page.next === after) {
        throw new Error("The server repeated a page cursor.");
      }
      after = page.next;
    } while (after);
    return records;
  },
  async record(id) {
    return json<VaultRecordJson>(
      await request("GET", `/api/vault/${encodeURIComponent(id)}`),
    );
  },
  async putRecord(id, write) {
    const response = await request(
      "PUT",
      `/api/vault/${encodeURIComponent(id)}`,
      write,
    );
    return (await json<{ revision: number }>(response)).revision;
  },
  async createRecords(batch) {
    await request("POST", "/api/vault/batch", batch);
  },
  async deleteRecord(id) {
    await request("DELETE", `/api/vault/${encodeURIComponent(id)}`);
  },
  async deleteRecords(ids, { of, leaving = false } = {}) {
    const response = await request(
      "POST",
      "/api/vault/delete",
      { ids, ...(of && { of }) },
      { leaving },
    );
    return (await json<{ deleted: number }>(response)).deleted;
  },
  async deleteAllChats({ leaving = false } = {}) {
    const response = await request(
      "POST",
      "/api/vault/delete",
      { of: "chats", all: true },
      { leaving },
    );
    return (await json<{ deleted: number }>(response)).deleted;
  },
};
