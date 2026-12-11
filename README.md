# bd-bank-routing-mcp

An [MCP](https://modelcontextprotocol.io) server that lets an AI assistant look up, check and explain Bangladeshi bank routing numbers (BEFTN), from the sourced dataset in [bd-bank-routing](https://github.com/MdHRShohel/bd-bank-routing): 63 banks and institutions, 11,426 branches.

It comes with an eval suite that measures whether a model uses the tools correctly, and above all whether it ever **states a routing number no tool returned**. An invented routing number doesn't fail loudly: it pays a salary into someone else's account.

## Tools

All four are read-only.

| Tool | What it does |
|---|---|
| `check_routing_number` | Is this a known branch, which bank and branch is it, can a salary be paid into it, and does the bank name stored with it agree? |
| `explain_routing_number` | Splits the nine digits into bank code (1–3), district (4–5), branch (6–8) and check digit (9). |
| `find_branches` | A bank's branches, by name or three-digit code, narrowed by district and branch name, with routing numbers. Says so when nothing matches, and lists the candidates when a name matches several banks. |
| `list_banks` | Every bank with its code, branch count and whether it can receive a salary. |

## Use it

Build it once, then point your MCP client at it.

```bash
git clone https://github.com/MdHRShohel/bd-bank-routing-mcp && cd bd-bank-routing-mcp
npm ci && npm run build
```

Claude Code:

```bash
claude mcp add bd-bank-routing -- node /path/to/bd-bank-routing-mcp/dist/server.js
```

Claude Desktop (`claude_desktop_config.json`):

```json
{ "mcpServers": { "bd-bank-routing": { "command": "node", "args": ["/path/to/bd-bank-routing-mcp/dist/server.js"] } } }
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

Results will be published here after the first full run.

## Tests

```bash
npm test   # unit tests for the logic, and an end-to-end test that talks to the built server over MCP
```

## Licence

Code under MIT. The routing data comes from [bd-bank-routing](https://github.com/MdHRShohel/bd-bank-routing) (data CC0).
