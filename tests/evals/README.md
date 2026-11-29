# tests/evals/

Questions asked of the real chat model, the way the app asks them, with the
answers checked by rule. The set follows the capability map
([src/features/chat/docs/capabilities.md](../../src/features/chat/docs/capabilities.md)):
one or more conversations for each of its rows, in English and Russian. It is
how a prompt, a tool or a model is compared with the one before.

## What is covered (and what is not)

Covered: 54 conversations, 63 questions, each marked with its row of the
map and what the map expects today (`now`, `weak`, `planned`). Each answer is
checked for:

- the tools called (one of those the question needs, or none);
- amounts: sent to the model only when the question asks for them;
- figures: every number in the answer found in a tool's result or the question
  (rounding and percentages allowed, dates and small counts aside);
- what it must say (a coin's name, a percentage, "the decision is yours");
- what no answer may do: give a verdict (buy, sell, hold), repeat the answer
  before it (mostly its words and no new figure), come back in another
  language, empty or with the model's markup.

Not covered: whether an answer is good, clear or right in what it explains.
That is read by a person in the run's file; a check that needs judgment would
be a second model, which costs as much again and grades itself. Not run in CI:
the real model costs neurons and answers differently from run to run.

## How to run

```sh
WORKERS_AI_TOKEN="$(pbpaste)" npm run eval                  # the whole set
WORKERS_AI_TOKEN="$(pbpaste)" npm run eval -- --only 5,11   # rows 5 and 11
WORKERS_AI_TOKEN="$(pbpaste)" npm run eval -- --only cardano-en --runs 3
npm run eval -- --recheck tests/evals/runs/<time>.json       # a saved run, checked again
```

The token is a Workers AI token copied to the clipboard; it is never written to
a file. The account's id comes from `wrangler.jsonc`. No database and no
Keyworth server are needed. A run prints one line per question (✓ or ✗ with
its flags) and a summary, and keeps the full answers, tool calls, what the
tools gave the model and the flags in `tests/evals/runs/<time>.json` (not in
git). `--recheck` reads such a file and checks its answers again with the
current `checks.ts` and `cases.ts`, without the model and without a token: the
way to see a fix to the checker on the answers that showed the mistake.

**What it costs:** Workers AI's free allowance is 10,000 neurons a day for the
whole account, live chat included, and the app's own budget does not see these
runs. The whole set takes about 1,600; the summary line gives the estimate.

## Approach

- **The app's own path.** The agent is the page's (`src/features/chat/agent.ts`)
  with its real tools (`tools.ts`) and the browser's model client. Each model
  step goes through what the server does: the conversation checked by
  `shared/schemas/chat.ts` and `toolCallsValid`, the request written by
  `worker/chat/request.ts` (model, prompt, tools, limits, language line), then
  to Workers AI. Only the session and the day's budget are left out.
- **A made-up portfolio** (`portfolio.ts`): two years of trades in six coins,
  Bitcoin about two thirds of it, Solana sold off entirely, Cardano down this
  month; daily prices drawn through the prices of the trades; days counted back
  from today, the day the model is told it is. A coin search answers from the
  same list.
- **Checks are pure functions** (`checks.ts`), unit-tested in
  `tests/unit/eval-checks.test.ts` on real answers of the development model.
- Workers AI's own refusals (429, 5xx) and steps that time out after 60
  seconds are tried again; the app does not, but they say nothing about the
  answer.

## Adding a case

Add it to `cases.ts` under its row of the map:

```ts
{
  id: "ada-share-en",
  row: 1,
  status: "now",
  turns: [
    {
      say: "How much of my portfolio is Cardano?",
      lang: "en",
      tools: ["get_portfolio"],
      amounts: "no",
      figures: true,
      mentions: /%/,
    },
  ],
},
```

A follow-up goes in the same case as a further turn. A new row of the map gets
its cases in the same branch as the row.

## Pitfalls

- **The checks are rules, so they can be wrong both ways.** A flag is a reason
  to read the answer, not a verdict on it; when the checker was wrong, fix the
  checker and its test, then `--recheck` the run. The first full run had nine
  such flags: dates written `30.10.2026`, Russian answers read as English
  because coin names are Latin, a correlation's `value` taken for an amount,
  working out the user's own target taken for a verdict, and a follow-up held
  to a tool it did not need.
- **A clean answer can still be wrong.** The figures check passes a number a
  tool gave, not a sum the model made of two of them; and it cannot see an
  answer that leaves out what its numbers depend on ("sell 15.93% of the
  portfolio" brings a 65.93% coin to 50% only if the money stays in the
  portfolio). Read the answers of the rows being worked on.
- **One run is not a measure.** The development model answers differently from
  run to run, even at temperature 0; compare with `--runs 2` or more before
  calling a change better.
- **A slow step is Workers AI's** (from 8 to 35 seconds now and then): not the
  prompt, and not counted as a failure.
- **A planned row fails by design** until its work is done; the summary keeps
  `now`, `weak` and `planned` apart.
