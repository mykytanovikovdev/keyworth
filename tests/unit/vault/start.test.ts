import { describe, expect, it } from "vitest";
import type { StartJson } from "../../../shared/schemas/start.ts";
import {
  holdStart,
  START_FRESH_MS,
  takeDevice,
  takeKeys,
  takePage,
} from "../../../src/vault/start.ts";

/*
 * What the app's first request brought for the vault: given once, and only
 * while fresh; after that the vault asks the server as before.
 */

const page = { records: [], next: null };
const answer = {
  session: { user: { id: "u1", name: "A", email: "a@example.test" } },
  keys: null,
  device: null,
  vault: { transaction: page, settings: page, conversation: page },
} satisfies StartJson;

describe("what the start brought", () => {
  it("is given once each, then the server is asked", () => {
    holdStart(answer, 1000);
    expect(takeKeys(1001)).toEqual({ keys: null });
    expect(takeKeys(1002)).toBeUndefined();
    expect(takeDevice(1003)).toEqual({ slot: null });
    expect(takeDevice(1004)).toBeUndefined();
    expect(takePage("transaction", 1005)).toBe(page);
    expect(takePage("transaction", 1006)).toBeUndefined();
    // Never brought at the start: a chat's messages.
    expect(takePage("message", 1007)).toBeUndefined();
  });

  it("is not given once it is old, nor after a signed-out start", () => {
    holdStart(answer, 0);
    expect(takeKeys(START_FRESH_MS + 1)).toBeUndefined();
    expect(takePage("settings", START_FRESH_MS + 2)).toBeUndefined();

    holdStart(answer, 0);
    holdStart({ session: null }, 1);
    expect(takeKeys(2)).toBeUndefined();
    expect(takePage("settings", 3)).toBeUndefined();
  });
});
