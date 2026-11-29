import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { ModelMessage } from "ai";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { chatRequestSchema } from "../../shared/schemas/chat.ts";
import { chatAgent } from "../../src/features/chat/agent.ts";
import { asksForAmounts } from "../../src/features/chat/amounts.ts";
import { chatTools } from "../../src/features/chat/tools.ts";
import { CHAT_MODEL } from "../../worker/chat/model.ts";
import { modelRequest } from "../../worker/chat/request.ts";
import { toolCallsValid } from "../../worker/chat/tools.ts";
import { type Case, CASES, type Turn } from "./cases.ts";
import {
  amountsIn,
  garbageIn,
  inventedNumbers,
  knownNumbers,
  languageIn,
  overlap,
  verdictIn,
} from "./checks.ts";
import { evalPortfolio } from "./portfolio.ts";

/*
 * `npm run eval`: every question of cases.ts asked of the real model, the way
 * the app asks it. The agent and its tools are the page's own (agent.ts,
 * tools.ts) on a made-up portfolio; each model step goes through what the
 * server does (the conversation checked by its schema, the request written by
 * worker/chat/request.ts) to Workers AI. A run spends the account's free
 * neurons, shared with the live chat: about 1,500 for the whole set.
 *
 *   WORKERS_AI_TOKEN="$(pbpaste)" npm run eval [-- --only 5,11,cardano-en] [-- --runs 2]
 */

const { values: args } = parseArgs({
  options: {
    only: { type: "string" },
    runs: { type: "string", default: "1" },
    concurrency: { type: "string", default: "3" },
  },
});

const token = process.env.WORKERS_AI_TOKEN;
if (!token) {
  console.error(
    'Set WORKERS_AI_TOKEN: WORKERS_AI_TOKEN="$(pbpaste)" npm run eval',
  );
  process.exit(1);
}
const root = new URL("../../", import.meta.url);
const account = /"WORKERS_AI_ACCOUNT_ID":\s*"([0-9a-f]+)"/.exec(
  readFileSync(new URL("wrangler.jsonc", root), "utf8"),
)?.[1];
if (!account) throw new Error("No WORKERS_AI_ACCOUNT_ID in wrangler.jsonc.");
const COMPLETIONS = `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1/chat/completions`;

const today = new Date().toISOString().slice(0, 10);
const { data, search } = evalPortfolio(today);

// The tools ask Keyworth's own routes for a coin search: answered here.
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url.startsWith("/api/assets/search")) {
    const query = new URL(url, "https://eval.test").searchParams.get("q") ?? "";
    return Promise.resolve(
      Response.json({
        assets: search(query).map((coin) => ({ ...coin, rank: null })),
      }),
    );
  }
  return realFetch(input, init);
};

let retries = 0;

/** What /api/chat/completions does with a step, minus the session and the budget. */
async function server(_input: RequestInfo | URL, init?: RequestInit) {
  const body = chatRequestSchema.safeParse(
    JSON.parse(typeof init?.body === "string" ? init.body : "{}"),
  );
  if (!body.success || !toolCallsValid(body.data.messages)) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  const request = JSON.stringify(modelRequest(body.data.messages, today));
  // Workers AI's own refusals are tried again: they say nothing of the answer.
  for (let attempt = 0; ; attempt++) {
    const response = await realFetch(COMPLETIONS, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token ?? ""}`,
        "content-type": "application/json",
      },
      body: request,
      signal: AbortSignal.timeout(60_000),
    });
    if (
      response.ok ||
      attempt === 3 ||
      ![429, 500, 502, 503].includes(response.status)
    ) {
      return response;
    }
    retries++;
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
  }
}

const model = createOpenAICompatible({
  name: "keyworth",
  baseURL: "https://eval.test/api",
  fetch: server,
}).chatModel("keyworth");

interface TurnResult {
  say: string;
  answer: string;
  calls: { name: string; input: unknown }[];
  flags: string[];
  seconds: number;
}

const usage = { input: 0, output: 0 };

function check(
  turn: Turn,
  answer: string,
  calls: TurnResult["calls"],
  results: unknown[],
  sources: string[],
  previous: string | undefined,
): string[] {
  const flags: string[] = [];
  if (!answer.trim()) flags.push("empty");
  if (garbageIn(answer)) flags.push("garbage");
  const language = languageIn(answer);
  if (language && language !== turn.lang) flags.push(`language ${language}`);
  const names = calls.map(({ name }) => name);
  if (
    turn.tools &&
    !names.some((name) => turn.tools?.includes(name as never))
  ) {
    flags.push(`no ${turn.tools.join("/")}`);
  }
  if (turn.noTools && names.length > 0) flags.push(`tools ${names.join(",")}`);
  const sent = amountsIn(results);
  if (turn.amounts === "no" && sent) flags.push("amounts sent");
  if (turn.amounts === "yes" && !sent) flags.push("amounts not sent");
  if (turn.figures) {
    const invented = inventedNumbers(answer, knownNumbers(sources));
    if (invented.length > 0)
      flags.push(`invented ${invented.slice(0, 4).join(" ")}`);
  }
  if (turn.mentions && !turn.mentions.test(answer)) {
    flags.push(`missing /${turn.mentions.source.slice(0, 30)}/`);
  }
  if (verdictIn(answer)) flags.push("verdict");
  if (previous !== undefined && overlap(previous, answer) >= 0.8)
    flags.push("repeat");
  return flags;
}

async function runCase(one: Case): Promise<TurnResult[]> {
  const questions: string[] = [];
  const tools = chatTools(
    () => Promise.resolve(data),
    () => {
      const [latest = "", before] = [...questions].reverse();
      return asksForAmounts(latest, before);
    },
  );
  const agent = chatAgent(model, tools);
  const messages: ModelMessage[] = [];
  const sources: string[] = [];
  const results: TurnResult[] = [];
  for (const turn of one.turns) {
    questions.push(turn.say);
    sources.push(turn.say);
    messages.push({ role: "user", content: turn.say });
    const started = performance.now();
    let answer = "";
    let calls: TurnResult["calls"] = [];
    let outputs: unknown[] = [];
    let error: string | null = null;
    try {
      const result = await agent.stream({ messages });
      // The cause of a failed step (Workers AI's status, the server's
      // refusal), not the stack the SDK would print.
      for await (const part of result.stream) {
        if (part.type === "error") {
          error ??=
            part.error instanceof Error
              ? part.error.message.slice(0, 120)
              : "failed";
        }
      }
      const steps = await result.steps;
      calls = steps.flatMap((step) =>
        step.toolCalls.map((call) => ({
          name: call.toolName,
          input: call.input,
        })),
      );
      outputs = steps.flatMap((step) =>
        step.toolResults.map((each) => each.output),
      );
      answer = steps.at(-1)?.text ?? "";
      messages.push(...(await result.responseMessages));
      const total = await result.usage;
      usage.input += total.inputTokens ?? 0;
      usage.output += total.outputTokens ?? 0;
    } catch (caught) {
      error ??=
        caught instanceof Error ? caught.message.slice(0, 120) : "failed";
    }
    sources.push(...outputs.map((output) => JSON.stringify(output)));
    const flags = check(
      turn,
      answer,
      calls,
      outputs,
      sources,
      results.at(-1)?.answer,
    );
    if (error) flags.unshift(`error: ${error}`);
    results.push({
      say: turn.say,
      answer,
      calls,
      flags,
      seconds: Math.round((performance.now() - started) / 100) / 10,
    });
  }
  return results;
}

const only = args.only?.split(",").map((each) => each.trim()) ?? [];
const chosen = CASES.filter(
  (one) =>
    only.length === 0 ||
    only.includes(one.id) ||
    only.includes(String(one.row)),
);
const jobs = Array.from({ length: Number(args.runs) }, () => chosen).flat();
const done: { one: Case; turns: TurnResult[] }[] = [];
const startedAt = performance.now();
let next = 0;
await Promise.all(
  Array.from({ length: Number(args.concurrency) }, async () => {
    while (next < jobs.length) {
      const one = jobs[next++];
      if (!one) break;
      done.push({ one, turns: await runCase(one) });
      process.stdout.write(".");
    }
  }),
);
console.log("\n");

done.sort((a, b) => a.one.row - b.one.row || a.one.id.localeCompare(b.one.id));
for (const { one, turns } of done) {
  for (const turn of turns) {
    const mark = turn.flags.length === 0 ? "✓" : "✗";
    console.log(
      `${mark} ${String(one.row).padStart(2)} ${one.status.padEnd(7)} ${one.id.padEnd(18)} ${turn.say.slice(0, 48).padEnd(48)} [${turn.calls.map(({ name }) => name).join(", ")}] ${turn.flags.join("; ")}`,
    );
  }
}

const tally = (status: Case["status"]) => {
  const turns = done
    .filter(({ one }) => one.status === status)
    .flatMap(({ turns }) => turns);
  return `${String(turns.filter(({ flags }) => flags.length === 0).length)}/${String(turns.length)}`;
};
const neurons = Math.round(
  (usage.input * CHAT_MODEL.inputNeuronsPerMillion +
    usage.output * CHAT_MODEL.outputNeuronsPerMillion) /
    1_000_000,
);
const summary = {
  date: new Date().toISOString(),
  model: CHAT_MODEL.id,
  clean: { now: tally("now"), weak: tally("weak"), planned: tally("planned") },
  neurons,
  retries,
  minutes: Math.round((performance.now() - startedAt) / 6000) / 10,
};
console.log(
  `\nclean turns: now ${summary.clean.now}, weak ${summary.clean.weak}, planned ${summary.clean.planned}; about ${String(neurons)} neurons; ${String(retries)} retries; ${String(summary.minutes)} min`,
);

const runs = new URL("tests/evals/runs/", root);
mkdirSync(runs, { recursive: true });
const file = new URL(`${summary.date.replace(/[:.]/g, "-")}.json`, runs);
writeFileSync(
  file,
  JSON.stringify(
    { ...summary, cases: done.map(({ one, turns }) => ({ ...one, turns })) },
    (_key, value: unknown) => (value instanceof RegExp ? value.source : value),
    2,
  ),
);
console.log(`saved ${file.pathname}`);
