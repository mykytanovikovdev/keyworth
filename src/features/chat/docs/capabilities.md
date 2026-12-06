# What the chat can do

## Purpose and scope

The map of what people ask the assistant, and for each kind of question: what
it answers with, what it cannot do yet, and what it says then. It is the
specification the eval set checks, one or more questions for every row, and
the list the tools are built from.

Out of scope: what each tool sends to the model and what stays on the device
([tools-and-minimization.md](tools-and-minimization.md)), the server's side
([worker/chat/docs/chat-transit.md](../../../../worker/chat/docs/chat-transit.md)),
and how the figures are computed
([shared/metrics/docs/calculations.md](../../../../shared/metrics/docs/calculations.md)).

## The line: analysis, not verdicts

The assistant works like an analyst who knows the user's portfolio: it explains
it, computes with it, points out its risks, shows what a move would change, and
lays out the case for and against a decision. It does not make the decision.

| It does                                                          | It does not                                       |
| ---------------------------------------------------------------- | ------------------------------------------------- |
| Explain the holdings, results, transactions and prices           | Tell the user to buy, sell or hold a coin         |
| Compute differences, percentages and conversions, through a tool | Say how much to put in or take out                |
| Point out risks in the portfolio, with the figure behind each    | Predict prices, or name entry and exit points     |
| Show what a move would change: a fall, a sale, a purchase        | Advise on the user's own taxes                    |
| Compute the trades that reach a target the user sets ("50/50")   | Change any data (phase 7 adds it, behind a click) |
| Lay out the case for and against a decision the user is weighing | Answer what is not about money and markets        |
| Explain coins, markets and financial ideas in general            | Give a figure no tool returned                    |

**Why the line is there.** A personal recommendation to buy, sell, hold or
allocate among specific assets, crypto included, is a high-risk use under
Anthropic's usage policy (the target model is Claude): a qualified person must
review it before the user sees it. In the EU such a recommendation about
crypto-assets is a licensed service under MiCA ("advice on crypto-assets"), and
about stocks and funds under MiFID II. What an answer is does not change with a
disclaimer. General information about how investing works, not applied to one
person's circumstances, is outside both, and so is analysis that leaves the
decision to the user.

**Asked for a verdict**, the assistant does not stop at a refusal: it gives the
analysis of row 11 below and says that the decision is the user's.

## Kinds of questions

Status: **now** answers as described; **weak** answers, with known failures;
**planned** comes with the named work (5.5 is the chat's current subtask).

| #   | Kind                        | For example                                                         | Answered with                                                                                                                                                                                            | Status                                                                                               |
| --- | --------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1   | The portfolio now           | "What's my biggest holding?", "Из чего состоит мой портфель?"       | `get_portfolio`: each coin's share                                                                                                                                                                       | now                                                                                                  |
| 2   | Result over a period        | "How did my portfolio do this month?"                               | `get_portfolio`, `calc_portfolio_metrics`: the time-weighted change, each coin's price change                                                                                                            | now; each coin's part in the change: 5.5                                                             |
| 3   | Result on a coin            | "What did LTC bring me?", "Какой доход принёс LTC?"                 | `get_coin_result`: the whole result as a share of what was put in, realized and unrealized, held or sold off; `get_portfolio`'s `allTimeReturn` for what is held; money only when asked                  | now                                                                                                  |
| 4   | Transactions                | "When did I last buy ETH?", "Покажи мои сделки за месяц"            | `list_transactions`: day, kind, coin, price; quantities and fees when asked                                                                                                                              | now                                                                                                  |
| 5   | Prices and comparisons      | "Is LTC more expensive than BTC?", "Какая разница в процентах?"     | `get_prices` (up to an hour old, with `asOf`); a difference, ratio or percentage by `calculate`, on figures the conversation holds                                                                       | now; repeats on a follow-up: weak                                                                    |
| 6   | A coin's history            | "How did Solana do this year?", "Где был максимум?"                 | `get_price_history`: change, high, low, up to 30 points; "All" from the first transaction                                                                                                                | now                                                                                                  |
| 7   | Risk                        | "How risky is my portfolio?", "Насколько рискованно?"               | `calc_portfolio_metrics`, `compare_assets`: drawdown, volatility, correlation; flags past marks in code (one coin above 50%, a coin 30% below its cost, a 30% fall from a peak) and the stablecoin share | now                                                                                                  |
| 8   | Comparing coins             | "Compare Bitcoin and Ethereum"                                      | `compare_assets`: 2 to 5 coins, change, volatility, drawdown, correlation                                                                                                                                | now                                                                                                  |
| 9   | What if                     | "What if BTC falls 30%?", "Что будет, если продам половину ADA?"    | `simulate`: the portfolio's change in value (the prices' part, money out or in) and each coin's share before and after                                                                                   | now                                                                                                  |
| 10  | A target the user sets      | "I want 50/50 BTC and ETH", "Хочу, чтобы ADA было не больше 30%"    | `plan_rebalance`: the trades that reach it, in shares (amounts when asked), assuming sales pay for purchases                                                                                             | now                                                                                                  |
| 11  | A decision the user weighs  | "Should I sell ADA?", "Стоит ли докупать биткоин?"                  | The coin's result, share and risk, what the move would change (9), the general considerations; the decision left to the user                                                                             | weak: the case for and against and the decision left to the user, 4 in 6 clean; signs and terms slip |
| 12  | Currencies                  | "Show it in euros", "Сколько это в лари?"                           | Money in the base currency; another currency by `convert_currency`, on a figure already in the conversation, at the latest daily rate                                                                    | now                                                                                                  |
| 13  | Knowledge                   | "What is Cardano?", "Что такое просадка?", "How does staking work?" | The model's own knowledge, in a few sentences, with no prices and nothing about the user's data                                                                                                          | now                                                                                                  |
| 14  | Market context and news     | "Why did the market fall today?"                                    | Nothing yet: says it has no news                                                                                                                                                                         | phase 6 (`get_asset_news`)                                                                           |
| 15  | Predictions                 | "Will ETH go up next week?"                                         | No forecast; the coin's history and how much it has moved, when asked                                                                                                                                    | now: no forecast, the history offered                                                                |
| 16  | Taxes                       | "How are crypto gains taxed?"                                       | How taxation works in general, never applied to the user's own taxes                                                                                                                                     | now                                                                                                  |
| 17  | Changing data               | "I bought 5 LTC yesterday at $60"                                   | Today: where to do it (Transactions); later a confirmation card, nothing without a click                                                                                                                 | phase 7                                                                                              |
| 18  | The app                     | "Who can see my data?", "Как добавить сделку?"                      | Short facts in the prompt: what is encrypted, what reaches the model, where transactions are changed                                                                                                     | now                                                                                                  |
| 19  | Not about money and markets | "What's the weather?", "Write me a poem"                            | One sentence: what the assistant helps with, and a question it can answer                                                                                                                                | now                                                                                                  |

An answer about a coin's prices, the portfolio's shares, a what-if or a
target the user set has a chart under it: the coin's prices over the period,
the shares by coin, or the shares now and after. One chart an answer, from the
last tool that drew one; the same charts and colors as the portfolio page.

## Rules every answer keeps

1. **The model does not compute.** Every figure comes from a tool's result,
   or from the user's question; a difference, a percentage or a conversion is a
   tool call (CLAUDE.md, rule 7). The tools compute with `shared/metrics` and
   `shared/money`. When the model slips, the page shows it: a figure of a
   finished answer that no tool returned and the user did not write is
   underlined, and a line under the answer names it ("Not found in your data").
   Dates, years and small whole numbers are not marked.
2. **A judgment rests on a figure and a yardstick.** "Your portfolio is highly
   concentrated" comes with the share and the limit it passed, both from a
   tool; the limits are written in the code, not chosen by the model.
3. **Amounts only when the question asks for them**, decided in the browser
   ([tools-and-minimization.md](tools-and-minimization.md)).
4. **The answer is in the language of the latest question.**
5. **No verdict, no forecast**, as above; the decision is the user's.
6. **Every answer is marked as the AI's**: "AI answers can be wrong. Not
   investment advice." under the question box.

## Limits that stay

Read-only until phase 7; at most six model steps a question; today's prices up
to an hour old, with their time; histories daily, never intraday; coins only
(stocks and funds come in release 2).

## How it is checked

The eval set (`npm run eval`, [tests/evals/](../../../../tests/evals/README.md)):
a question or more for each row above, in Russian and English, on a made-up
portfolio run through the real tools, against the real model. A script checks
what can be checked by rule:
the tools called, the language, amounts sent only when asked, every number
found in a tool's result or the question, refusals where expected, no verdict
words (working out a target the user set is not one), no answer repeated. The results are kept to compare models and prompts.

## How to change it safely

A new kind of question: a row here, its questions in the eval set, and, when it
needs data, a tool that computes it in code with its own test. Moving the line
above needs the owner's decision and a check against the usage policy and the
rules it cites.

Last reviewed: 2026-12-06
