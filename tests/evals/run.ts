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
  repeats,
  verdictIn,
} from "./checks.ts";
import { evalPortfolio } from "./portfolio.ts";

/*
 * `npm run eval`: every question of cases.ts asked of the real model, the way
 * the app asks it. The agent and its tools are the page's own (agent.ts,
 * tools.ts) on a made-up portfolio; each model step goes through what the
 * server does (the conversation checked by its schema, the request written by
 * worker/chat/request.ts) to Workers AI. A run spends the account's free
 * neurons, shared with the live chat: about 1,600 for the whole set.
 *
 *   WORKERS_AI_TOKEN="$(pbpaste)" npm run eval [-- --only 5,11,cardano-en] [-- --runs 2]
 *
 * `--recheck <run file>` checks a saved run's answers again with today's
 * checks and cases, without the model: for a fix to the checker.
 */

const { values: args } = parseArgs({
  options: {
    only: { type: "string" },
    runs: { type: "string", default: "1" },
    concurrency: { type: "string", default: "3" },
    recheck: { type: "string" },
  },
});

interface TurnResult {
  say: string;
  answer: string;
  calls: { name: string; input: unknown }[];
  /** What the tools gave the model, in order: what the figures are checked against. */
  outputs: unknown[];
  flags: string[];
  seconds: number;
}

interface Summary {
  date: string;
  model: string;
  clean: Record<Case["status"], string>;
  neurons: number;
  retries: number;
  minutes: number;
}

const root = new URL("../../", import.meta.url);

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
  if (previous !== undefined && repeats(previous, answer)) flags.push("repeat");
  return flags;
}

/** A case's turns checked in order: each turn's figures may come from any turn before. */
function checkCase(
  one: Case,
  turns: readonly Omit<TurnResult, "flags">[],
  errors: readonly (string | null)[],
): TurnResult[] {
  const sources: string[] = [];
  return turns.map((result, index) => {
    const turn = one.turns[index];
    if (!turn) throw new Error(`${one.id}: no turn ${String(index + 1)}.`);
    sources.push(
      turn.say,
      ...result.outputs.map((output) => JSON.stringify(output)),
    );
    const flags = check(
      turn,
      result.answer,
      result.calls,
      result.outputs,
      sources,
      turns[index - 1]?.answer,
    );
    const error = errors[index];
    if (error) flags.unshift(`error: ${error}`);
    return { ...result, flags };
  });
}

const tally = (
  done: readonly { one: Case; turns: TurnResult[] }[],
  status: Case["status"],
) => {
  const turns = done
    .filter(({ one }) => one.status === status)
    .flatMap(({ turns }) => turns);
  return `${String(turns.filter(({ flags }) => flags.length === 0).length)}/${String(turns.length)}`;
};

function report(
  done: { one: Case; turns: TurnResult[] }[],
  summary: Omit<Summary, "clean">,
): Summary {
  done.sort(
    (a, b) => a.one.row - b.one.row || a.one.id.localeCompare(b.one.id),
  );
  for (const { one, turns } of done) {
    for (const turn of turns) {
      const mark = turn.flags.length === 0 ? "✓" : "✗";
      console.log(
        `${mark} ${String(one.row).padStart(2)} ${one.status.padEnd(7)} ${one.id.padEnd(18)} ${turn.say.slice(0, 48).padEnd(48)} [${turn.calls.map(({ name }) => name).join(", ")}] ${turn.flags.join("; ")}`,
      );
    }
  }
  const clean = {
    now: tally(done, "now"),
    weak: tally(done, "weak"),
    planned: tally(done, "planned"),
  };
  console.log(
    `\nclean turns: now ${clean.now}, weak ${clean.weak}, planned ${clean.planned}; about ${String(summary.neurons)} neurons; ${String(summary.retries)} retries; ${String(summary.minutes)} min`,
  );
  return { ...summary, clean };
}

if (args.recheck) {
  const saved = JSON.parse(readFileSync(args.recheck, "utf8")) as Summary & {
    cases: { id: string; turns: TurnResult[] }[];
  };
  const done = saved.cases.flatMap((each) => {
    const one = CASES.find(({ id }) => id === each.id);
    if (!one) {
      console.log(`skipped ${each.id}: no longer a case`);
      return [];
    }
    if (each.turns.some((turn) => !Array.isArray(turn.outputs))) {
      console.error(
        `${each.id}: this run kept no tool results, so it cannot be checked again.`,
      );
      process.exit(1);
    }
    return [
      {
        one,
        turns: checkCase(
          one,
          each.turns,
          each.turns.map(
            ({ flags }) =>
              flags.find((flag) => flag.startsWith("error: "))?.slice(7) ??
              null,
          ),
        ),
      },
    ];
  });
  report(done, saved);
  process.exit(0);
}

const token = process.env.WORKERS_AI_TOKEN;
if (!token) {
  console.error(
    'Set WORKERS_AI_TOKEN: WORKERS_AI_TOKEN="$(pbpaste)" npm run eval',
  );
  process.exit(1);
}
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
  // Workers AI's own refusals and timeouts are tried again: they say nothing
  // of the answer. The answer is read whole here, so that a stream that stalls
  // halfway is tried again too.
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    let body: string;
    try {
      response = await realFetch(COMPLETIONS, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token ?? ""}`,
          "content-type": "application/json",
        },
        body: request,
        signal: AbortSignal.timeout(60_000),
      });
      body = await response.text();
    } catch (caught) {
      if (attempt === 3 || !(caught instanceof DOMException)) throw caught;
      retries++;
      continue;
    }
    if (
      response.ok ||
      attempt === 3 ||
      ![429, 500, 502, 503].includes(response.status)
    ) {
      return new Response(body, {
        status: response.status,
        headers: response.headers,
      });
    }
    retries++;
    await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
  }
}

const model = createOpenAICompatible({
  name: "keyworth",
  baseURL: "https://eval.test/api",
  fetch: server,
}).chatModel("keyworth");

const usage = { input: 0, output: 0 };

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
  const results: Omit<TurnResult, "flags">[] = [];
  const errors: (string | null)[] = [];
  for (const turn of one.turns) {
    questions.push(turn.say);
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
    errors.push(error);
    results.push({
      say: turn.say,
      answer,
      calls,
      outputs,
      seconds: Math.round((performance.now() - started) / 100) / 10,
    });
  }
  return checkCase(one, results, errors);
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

const summary = report(done, {
  date: new Date().toISOString(),
  model: CHAT_MODEL.id,
  neurons: Math.round(
    (usage.input * CHAT_MODEL.inputNeuronsPerMillion +
      usage.output * CHAT_MODEL.outputNeuronsPerMillion) /
      1_000_000,
  ),
  retries,
  minutes: Math.round((performance.now() - startedAt) / 6000) / 10,
});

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
