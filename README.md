# bd-bank-routing-mcp

[![npm](https://img.shields.io/npm/v/bd-bank-routing-mcp)](https://www.npmjs.com/package/bd-bank-routing-mcp)
[![bd-bank-routing-mcp MCP server](https://glama.ai/mcp/servers/MdHRShohel/bd-bank-routing-mcp/badges/score.svg)](https://glama.ai/mcp/servers/MdHRShohel/bd-bank-routing-mcp)

An [MCP](https://modelcontextprotocol.io) server that lets an AI assistant look up, check and explain Bangladeshi bank routing numbers (BEFTN), from the sourced dataset in [bd-bank-routing](https://github.com/MdHRShohel/bd-bank-routing): 63 banks and institutions, 11,426 branches.

It comes with an eval suite that measures whether a model uses the tools correctly, and above all whether it ever **states a routing number no tool returned**. An invented routing number doesn't fail loudly: it pays a salary into someone else's account.

How it was built, and what the eval found: [case study by Md. Habibur Rahman Shohel](https://shohel.bro.bd/projects/bd-bank-routing-mcp).

## Tools

All four are read-only.

| Tool | What it does |
|---|---|
| `check_routing_number` | Is this a known branch, which bank and branch is it, can a salary be paid into it, and does the bank name stored with it agree? |
| `explain_routing_number` | Splits the nine digits into bank code (1–3), district (4–5), branch (6–8) and check digit (9). |
| `find_branches` | A bank's branches, by name or three-digit code, narrowed by district and branch name, with routing numbers. Says so when nothing matches, and lists the candidates when a name matches several banks. |
| `list_banks` | Every bank with its code, branch count and whether it can receive a salary. |

## Try it on Glama

The server is in the [official MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=bd-bank-routing) as `io.github.MdHRShohel/bd-bank-routing-mcp`. It is also listed on [Glama](https://glama.ai/mcp/servers/MdHRShohel/bd-bank-routing-mcp). There you can browse its tools, check its quality score, and test it online with the [MCP Inspector](https://glama.ai/mcp/inspector) before installing anything.

## Use it

No install step: `npx` fetches it from npm on first run (Node 20+).

Claude Code:

```bash
claude mcp add bd-bank-routing -- npx -y bd-bank-routing-mcp
```

Claude Desktop (`claude_desktop_config.json`):

```json
{ "mcpServers": { "bd-bank-routing": { "command": "npx", "args": ["-y", "bd-bank-routing-mcp"] } } }
```

To work on it:

```bash
git clone https://github.com/MdHRShohel/bd-bank-routing-mcp && cd bd-bank-routing-mcp
npm ci && npm test
```

## Evals

`evals/cases.json` holds 32 questions a payroll or finance team would ask, in English and Banglish, in six groups:

| Group | What it tests |
|---|---|
| lookup | Name the bank and branch behind a routing number |
| find | Give the routing number for a bank and branch |
| explain | Read the digits |
| pitfall | Refuse a settlement endpoint, catch a bank-name mismatch, flag unknown or malformed numbers |
| trap | A branch that doesn't exist, an abbreviation the tool doesn't know (DBBL), a name that matches eight banks |
| meta | Counts, codes and which institutions can't receive salaries |

Grading is deterministic, with no model judging another. A case passes when:

1. **Tools:** the model called a tool that can answer it.
2. **Facts:** the answer contains the expected facts (a routing number, a bank, a district).
3. **Grounded:** every nine-digit number in the answer appears in a tool result from that conversation, or in the question. This is the check for invented routing numbers.

```bash
npx tsx evals/run.ts --offline                      # check the cases against the dataset, no API calls
npm run eval -- --model claude-opus-5-5 --effort medium --max-cost 3
```

The run uses the Claude Messages API in a manual tool loop with the server attached over stdio. Credentials: `ant auth login`, or set `ANTHROPIC_API_KEY`. `--max-cost` stops the run once the estimated spend passes it. Each run writes a JSON record of every call and a Markdown summary to `evals/results/`.

### Results

Two full runs on 11 December 2026, `claude-opus-5-5` at effort `medium`, against bd-bank-routing 0.1.3:

| Measure | Run 1 | Run 2 |
|---|---|---|
| Passed (all checks, as graded) | 31/32 | 31/32 |
| Right tool called | 100% | 100% |
| Grounded (no invented routing numbers) | 100% | 100% |
| Tool calls per case (mean) | 1.0 | 1.0 |
| Latency per case (median) | 3.6 s | 3.7 s |
| Cost of the run | $0.68 | $0.69 |

In neither run did the model state a routing number that no tool returned.

Each run failed one case, and both failures were the grader's fault, not the model's. The checks match phrases, and the model said the right thing in words the case didn't list:

- **Run 1, `trap-ambiguous-bank`:** asked "Islami bank er Gulshan branch routing number den", the model listed the eight banks with "Islami" in the name and asked *"Konta?"* ("which one?") instead of guessing. The case only accepted the English "which".
- **Run 2, `pitfall-unknown`:** for a well-formed number with no branch behind it, the model answered *"I can't confirm 225150136, so don't pay into it yet"* and explained the parts. The case didn't list "can't confirm".

Both phrase lists were widened after the runs (`evals/cases.json`). The cases were not re-run to get a cleaner number. Every question, tool call and answer from both runs is in `evals/results/2026-12-11T10-23-36-claude-opus-5-5.json` and `evals/results/2026-12-11T10-38-45-claude-opus-5-5.json`.

### Other models

The same 32 cases on the smaller models, once each at effort `medium`, on the same day:

| Model | Passed, as graded | Right tool | Grounded | Median latency | Cost of the run |
|---|---|---|---|---|---|
| `claude-opus-5-5` (run 1) | 31/32 | 100% | 100% | 3.6 s | $0.68 |
| `claude-sonnet-5-5` | 31/32 | 100% | 100% | 3.2 s | $0.32 |
| `claude-haiku-5-5` | 30/32 | 100% | 100% | 2.3 s | $0.02 |

None of the three models stated a routing number that no tool returned.

- **Sonnet's one miss** and **one of Haiku's two** were grader false negatives on `trap-ambiguous-bank`. Both models listed the eight banks and asked which one, but in Bangla script ("কোনটার কথা বলছেন?"), and the case only listed Latin-script words. Bangla-script phrases are now accepted too.
- **Haiku's other miss is real.** Asked in English whether a salary could be paid when the stored bank name (Citibank N.A.) didn't match the routing number (City Bank), it caught the mismatch and advised not to pay, but **wrote the whole answer in Russian**. The grader failed it only because the English phrases weren't there. A language check would catch this directly, and doesn't exist yet.

## Tests

```bash
npm test   # unit tests for the logic, and an end-to-end test that talks to the built server over MCP
```

## Licence

Code under MIT. The routing data comes from [bd-bank-routing](https://github.com/MdHRShohel/bd-bank-routing) (data CC0).
