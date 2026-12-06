import { queryOptions } from "@tanstack/react-query";
import { createAuthClient } from "better-auth/client";
import type { SessionJson, StartJson } from "../../../shared/schemas/start.ts";
import { holdStart } from "../../vault/start.ts";

/**
 * Better Auth's browser client. The API is on the same origin, so requests
 * carry the httpOnly session cookie and need no base URL or token handling.
 */
export const authClient = createAuthClient();

/**
 * The current session, or null when signed out. Shared through TanStack Query
 * so routes, the header and settings read one cached value; sign-in, sign-out
 * and account deletion update it.
 */
/** Whether this page has had its start answer (`GET /api/start`). */
let started = false;

export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: async (): Promise<SessionJson | null> => {
    // The page's first ask brings what unlocking needs with it (keys, this
    // device's half, the first pages), held for the vault (src/vault/start.ts).
    if (!started) {
      const response = await fetch("/api/start", {
        headers: { accept: "application/json" },
      });
      if (!response.ok) throw new Error("Could not load the session.");
      const answer = (await response.json()) as StartJson;
      holdStart(answer);
      started = true;
      return answer.session;
    }
    const { data, error } = await authClient.getSession();
    if (error) throw new Error(error.message ?? "Could not load the session.");
    if (!data) return null;
    const { id, name, email } = data.user;
    return { user: { id, name, email } };
  },
  staleTime: 5 * 60 * 1000,
});

/** Starts Google sign-in; the browser leaves for Google on success. */
export async function signInWithGoogle(callbackURL = "/") {
  const { error } = await authClient.signIn.social({
    provider: "google",
    callbackURL,
    errorCallbackURL: "/sign-in",
  });
  if (error) throw new Error(error.message ?? "Could not start sign-in.");
}
