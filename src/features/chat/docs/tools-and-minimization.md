# The chat's tools and what reaches the model

## Purpose and scope

The chat's model answers from numbers the browser hands it: the agent's loop
runs in the browser, and so do its tools, on the decrypted transactions. This
document covers what each tool sends to the model, what never leaves the
device, and the limits the browser keeps to. Every tool is read-only (phase 5):
none can add, change or delete anything.

Out of scope: the server's side of the transit (checks, the model's
instructions, the budget, nothing logged), in
[worker/chat/docs/chat-transit.md](../../../../worker/chat/docs/chat-transit.md);
how the figures are computed, in
[shared/metrics/docs/calculations.md](../../../../shared/metrics/docs/calculations.md).

## How it works

1. A question goes into the tab's conversation (`conversation.ts`): an AI SDK
   `ToolLoopAgent` whose model is `@ai-sdk/openai-compatible` pointed at
   `/api/chat/completions`. Each model step is one request.
2. When the model calls a tool, `tools.ts` runs it here. The data comes from
   `chat-data.ts`: the same queries as the portfolio and transactions pages
   (decrypted transactions, settings, prices, histories, rates), so their cache
   is shared.
3. The tool's result goes back with the next step, as JSON, to the model. The
   steps line shows each call and what the AI received from it
   (`step-words.ts`).

| Tool                     | Sends by default                                                                                                                                                                                       | Adds with `includeAmounts`                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `search_asset`           | Coins found by name or ticker: id, ticker, name                                                                                                                                                        | —                                                                                                  |
| `get_portfolio`          | The period's dates and change; each coin held: share, price change over the period, the gain or loss on it against its cost                                                                            | Quantities, values, average cost, unrealized profit; the total, the period's gain, all-time profit |
| `list_transactions`      | Newest first: day, kind, coin, price per coin and its currency; how many match                                                                                                                         | Quantities; fees and their currency                                                                |
| `get_prices`             | Today's price of each coin asked, in the base currency, and when the prices are from                                                                                                                   | —                                                                                                  |
| `get_price_history`      | A coin's change, high and low over a period, and up to 30 of its daily prices; "All" is since the first transaction of the coin, a year for one never held                                             | —                                                                                                  |
| `calc_portfolio_metrics` | The period's change, largest drop and volatility; each coin's share and price change; risk flags, each with its figure, Keyworth's mark and a sentence; the share in stablecoins                       | —                                                                                                  |
| `compare_assets`         | 2–5 coins: change, volatility, largest drop, and their correlations                                                                                                                                    | —                                                                                                  |
| `get_coin_result`        | One coin, held or sold off: its whole result as a share of what was put into it, split into realized, unrealized and income; the days of its first and last trade, how many buys and sells; a sentence | What was put in, realized and unrealized profit, income, the whole profit                          |
| `plan_rebalance`         | For a target the user set: each coin's share now and after, the trade as a share of the portfolio and of its holding, a sentence for each, and what it assumes                                         | Each trade's value and quantity; the total                                                         |
| `simulate`               | A what-if the user asks: the portfolio's change in value, split into the prices' part and money taken out or put in, a sentence saying which is which, each coin's share before and after              | Each coin's value after; the totals before and after, the money taken out                          |
| `convert_currency`       | A figure already in the conversation in another currency, at the latest daily rate, with the rate and a sentence                                                                                       | —                                                                                                  |
| `calculate`              | A difference, ratio, percentage change or sum of figures already in the conversation, and the figures it took                                                                                          | —                                                                                                  |

Ratios are rounded to four places (a percentage to one decimal), money to two,
prices to six significant digits. Prices and histories are converted to the
base currency at each day's rate; a day without a rate is left out.

## Invariants

1. **Amounts only when the question asks for them.** Without `includeAmounts`, no
   result holds a quantity, value, total, gain, cost, profit or fee. The model is
   told to set it only then (`shared/schemas/chat-tools.ts`), and **the browser
   decides**: `asksForAmounts` (`amounts.ts`) reads the latest question, and a
   follow-up ("And Bitcoin?") the one before it. Otherwise the amounts stay here,
   whatever the model asked for; it is told so in the result, and the steps line
   says what was really sent.
2. **Notes never go.** A transaction's note is the person's own words; no tool
   sends it, with or without `includeAmounts`.
3. **Nothing says who is asking.** No tool sends the name, email or user id,
   and the server adds none.
4. **The model computes nothing.** Every figure comes from `summarize` or
   `shared/metrics` (CLAUDE.md, rule 7); a tool only selects and rounds. When an
   answer needs a difference, a ratio, a percentage change or a sum, the model
   calls `calculate`, which computes on decimals (`shared/metrics/arithmetic.ts`)
   and **only with figures the conversation holds** (`figures.ts`): the user's
   messages and the tools' results, never the model's own text or tool inputs.
   A figure from nowhere is refused, so an invented number cannot come back
   looking computed. It sends nothing the model did not already have.
5. **A chart goes to the page, never to the model.** A tool that draws one
   (`get_portfolio`, `calc_portfolio_metrics`, `get_price_history`,
   `simulate`, `plan_rebalance`) hands it to the page through `drew`, by the
   call's id, beside its result: the result the model gets is the same as
   without it. A chart holds market prices and shares only, so "Hide
   amounts" has nothing to hide in it; an answer shows the last one its tools
   drew (`charts.ts`).
6. **The tools only read.** None writes to the vault or calls a route that
   changes anything.
7. **At most six model steps a question** (`CHAT_LIMITS.maxSteps`), the same
   limit the server enforces, and no step is retried on its own.
8. **The browser sends at most the latest 40 messages**, cut only before a
   question (`history.ts`): the server refuses more, and a cut after a question
   could leave a tool's result without its call. The model gets the latest 20 of
   them ([chat-transit.md](../../../../worker/chat/docs/chat-transit.md)).
9. **What a tool returned is never kept.** The chat is kept encrypted
   ([chat-history.md](chat-history.md)) without it, and the open conversation
   leaves memory on New chat, when another chat is opened and when the vault
   locks (with the decrypted queries, `src/App.tsx`). Nothing of it is written
   to the browser's own storage.

## Decisions and alternatives

- **Tools in the browser, not on the server** (CLAUDE.md, rule 9): the server
  never has the decrypted data, so it could not run them.
- **`DirectChatTransport`** runs the agent in process for `useChat`. Rejected:
  `useChat`'s default HTTP transport, which would need a route of ours to run
  the loop on the server.
- **Each coin's price change, not its "part in the change"**: a contribution
  per coin needs a calculation `shared/metrics` does not have yet. The field is
  called `priceChange` and the tool's description says what it is: a coin bought
  yesterday can be down 30% over the month in a portfolio that is not.
- **The gain or loss on a coin goes as a ratio to its cost** (`allTimeReturn`, the
  portfolio page's "Profit / loss" in percent). Without it, "What did LTC bring
  me?" had no figure to answer with, and the model gave the coin's price change
  instead (2026-11-25). It covers what is held now; a coin's whole result,
  what was sold included, is `get_coin_result`'s.
- **Prices in the base currency**, at each day's rate, so the model never
  mixes currencies in one answer.
- **Words, not the model, decide about amounts.** The development model asked for
  them on "How did my portfolio do this month?" (2026-11-25) although told not to.
  `amounts.ts` holds words and signs that can hardly mean anything else, in the
  languages people here write in, with currency signs and codes for the rest. It
  errs on the side of keeping back: a question it misses is asked again with
  "in dollars". Rejected: asking the person to confirm each time (a click for
  every question about money) and trusting the model.
- **At most 30 points of a price history**: enough to describe its shape at a
  fraction of the tokens; the change, high and low come from every day.
- **`calculate` takes a few named operations, not an expression.** The model
  asked for the difference of two prices in percent and computed it wrong in its
  head (eval run 2026-11-29: 141,935% for 141,835%). Rejected: an expression
  parser (more to get wrong, and `eval` is out under the CSP) and one tool per
  question ("BTC against LTC"), which would not cover the next question. A
  figure counts as seen as the model fairly writes it: rounded to the places it
  shows, a share as a percentage or the other way; whole numbers up to 100 pass
  (halves, counts).
- **Risk flags are figures past marks written in code** (`shared/metrics/flags.ts`):
  one coin above 50% of the portfolio, a coin held 30% or more below its cost,
  a fall of 30% or more from a peak over the period. The model quotes a flag's
  figure and mark; it does not decide on its own that a portfolio is "risky".
  The marks are yardsticks for pointing a risk out, not advice, and changing
  one is a change to this file and its test. Stablecoins (USDT, USDC, as
  elsewhere in the app) come as a share, with no mark: how much to hold in them
  is the user's call.
- **A coin's whole result is a share of the money put into it** (every
  purchase with its fee), not of its cost today: a coin sold off entirely has
  no cost left, and "What did Solana bring me?" was answered "I don't see
  Solana" (eval run 2026-11-29). Coins received (transfers, income) put no money
  in: a coin only received has no share, and the tool says why.
- **`plan_rebalance` works out the user's own target, never one of its own**
  (the line in [capabilities.md](capabilities.md)). What is sold pays for what
  is bought, so the total stays the same; the result says so (`assumes`),
  because the model left the assumption out when it computed in its head. Coins
  the user did not name share the rest in their current proportions: the
  model's choice of a coin for the money would be a recommendation, so
  `restInto` is refused unless the user's own words name that coin (ticker,
  name or id; a Russian name such as «эфир» is not matched, and the rest is
  spread). Each trade comes with a sentence: the development model read "buy
  187% of the holding" as "it grows by 87%".
- **`simulate` is the user's scenario, not a forecast**: it takes the move the
  user names (a 30% fall, half of a coin sold, $2,000 more in a coin) and says
  what it would do to today's portfolio; it never says what prices will do. A
  sale's money leaves the portfolio, which tracks coins only, unless the user
  names a coin for it (checked like `restInto`); an amount to buy for must be in
  the conversation, like `calculate`'s figures. The change in value comes in
  parts with a sentence for each: the development model called money taken out
  by a sale "the portfolio's return".
- **Another currency by a tool, on a figure already there.** The tools keep
  money in the base currency, so one answer never mixes currencies; "in euros"
  or "в лари" converts a price or a total the model already has, checked like
  `calculate`'s figures, at the central banks' latest daily rate (the rates the
  portfolio page uses, loaded for a currency the portfolio does not use; a
  weekend takes Friday's). Stablecoins are coins, not currencies, here.
- **A percentage change comes in percent** (`percentChange: 141836.08`), unlike
  the other tools' ratios: its name and the description say so, and it is the
  figure the answer gives.

## Edge cases and failures

| Case                                   | What the model gets                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Amounts asked for by the model only    | `amounts: "Not sent…"` in place of them, and the steps line says they stayed                                                          |
| Amounts an earlier question asked for  | They stay in the conversation the model gets with later questions, until New chat; a kept chat is read back without any tool's result |
| No transactions yet                    | `{ holdings: [], note: "The user has no transactions yet." }`                                                                         |
| A coin without a price today           | Its price is `null`; the portfolio notes that shares leave it out                                                                     |
| A coin without history                 | `get_price_history`: `error: "No prices for this coin."`                                                                              |
| A market request fails inside a tool   | The tool fails; the model is told the call failed and says so                                                                         |
| A target the portfolio cannot meet     | `plan_rebalance`: `error` saying why (over the whole, a coin named twice, nothing to take the rest, `restInto` not named by the user) |
| A what-if that cannot be worked out    | `simulate`: `error` saying why (a sale of a coin not held, a coin named twice, an amount from nowhere, `into` not named by the user)  |
| A currency without a rate              | `convert_currency`: `error` (no rates for that code, or none available now); nothing converted                                        |
| `calculate` with a figure from nowhere | `error: "Not computed: … is in no tool result or user message…"`; nothing computed                                                    |
| The server refuses a step (429, 502…)  | No retry; the page says why (`refusals.ts`), with Try again where it helps                                                            |
| Today's limit is reached               | The box is disabled until the reset time the server gave, then reopens                                                                |

## How it is tested

- `tests/unit/chat/tools.test.ts`: each tool on made-up transactions and
  markets; without `includeAmounts` no amount key and no note anywhere in the
  results, with it the amounts are there; prices in a base currency other than
  the dollar; history sampling; correlations; amounts asked for by the model
  and not by the question kept back; `calculate` exact on the figures the
  conversation holds and refusing one it does not. Mutation-checked: making any
  amount unconditional, sending a note or skipping the conversion fails it.
- `tests/unit/chat/figures.test.ts`: which numbers a conversation holds (the
  user's words and the tools' results, not the model's text or tool inputs) and
  how a figure may be written; `tests/unit/metrics/arithmetic.test.ts`: the
  operations, exact, and division by zero refused;
  `tests/unit/metrics/rebalance.test.ts`: targets, caps and floors, the rest
  spread or put into one coin, and the targets that cannot be met, on a
  portfolio worked out by hand. `plan_rebalance` in `tools.test.ts`: amounts
  only when asked, `restInto` only for a coin the user named.
  `tests/unit/metrics/scenario.test.ts`: a price move, a sale (its money out or
  into a coin), a purchase, prices before sales, and each part of the change
  kept apart; `simulate` in `tools.test.ts`: the parts and their sentences,
  amounts only when asked, a purchase only for the user's own amount.
  `tests/unit/metrics/flags.test.ts`: each mark at its edge; the flags in
  `calc_portfolio_metrics` in `tools.test.ts`.
  `tests/unit/metrics/coin-result.test.ts`: a coin sold off, only purchases
  counted as put in, no sum without a rate; `get_coin_result` in
  `tools.test.ts`: held and sold off, amounts only when asked.
  `convert_currency` in `tools.test.ts`: a figure from the conversation at the
  rate, and a figure from nowhere, an unknown code and a missing rate refused.
- `tests/unit/chat/amounts.test.ts`: which questions ask for amounts, in six
  languages, the starter questions among those that do not; follow-ups.
- `tests/unit/chat/history.test.ts`: the latest messages within the limit, cut
  only before a question, each tool result counted.
- `tests/e2e/chat.spec.ts`: the whole loop in the production build with the
  model answered in the browser; the tool's result as sent on the wire holds a
  share and no quantity, price paid or value, and no request carries a
  `system` message or the user's email
  ([tests/e2e/docs/chat-flows.md](../../../../tests/e2e/docs/chat-flows.md)).

## How to change it safely

A new field in a tool's result: decide whether it is an amount; if so, put it
behind `includeAmounts` and add its key to the test's list. A new tool: its
definition in `shared/schemas/chat-tools.ts`, its `execute` in `tools.ts`, its
words in `step-words.ts` (saying what the AI receives), and a test of what it
keeps back. Never send free text the person wrote other than the question.

Last reviewed: 2026-12-06
