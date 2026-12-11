// Eval runner: does a model use this MCP server correctly?
//
// Starts the built server over stdio, hands its tools to Claude through the
// Messages API, and runs each case in evals/cases.json in a manual tool loop.
// Grading is deterministic, no model judges another:
//   tools     the model called at least one of the case's `must_call` tools
//   facts     the answer contains every `expect_in_answer` string
//   any       the answer contains at least one `expect_any` string
//   grounded  every nine-digit number in the answer came from a tool result
//             (or the question): the check for invented routing numbers
//
// usage: npm run eval -- [--model claude-opus-5-5] [--effort medium] [--case id] [--limit n]
//                        [--max-cost 3] [--offline]
// --offline checks the cases against the dataset without calling the API.
import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type Case = { id: string; category: string; question: string; must_call: string[]; expect_in_answer?: string[]; expect_any?: string[] };
type Call = { name: string; input: unknown; result: string; is_error: boolean };
type Grades = { tools: boolean; facts: boolean; any: boolean; grounded: boolean };
type Result = Case & {
  pass: boolean; grades: Grades; invented: string[]; error?: string; stop_reason: string | null; served_by: string[];
  calls: Call[]; answer: string; input_tokens: number; output_tokens: number; cost_usd: number; ms: number;
};

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const flag = (name: string) => process.argv.includes(`--${name}`);

const MODEL = arg("model", "claude-opus-5-5")!;
const EFFORT = arg("effort", "medium") as "low" | "medium" | "high" | "xhigh" | "max";
const MAX_COST = Number(arg("max-cost", "3"));
const MAX_TURNS = 8;
// $ per million tokens, input/output (Claude API list prices, Nov 2026). Only used for the spend guard and the report.
const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};
const SYSTEM =
  "You help payroll and finance teams in Bangladesh with bank routing numbers. Use the tools for every routing number, bank, " +
  "branch or district fact. Never state a routing number that a tool did not return. If a tool finds nothing, or a name matches " +
  "several banks, say so plainly and ask, rather than guessing. Answer in the language the user wrote in, briefly.";

let cases: Case[] = JSON.parse(readFileSync(path.join(here, "cases.json"), "utf8"));
if (arg("case")) cases = cases.filter((c) => c.id === arg("case"));
if (arg("limit")) cases = cases.slice(0, Number(arg("limit")));

const nineDigit = (s: string) => s.match(/(?<!\d)\d{9}(?!\d)/g) ?? [];
const has = (text: string, needle: string) => text.toLowerCase().includes(needle.toLowerCase());

const mcp = new Client({ name: "bd-bank-routing-evals", version: "0.1.0" });
await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist/server.js")] }));
const { tools: mcpTools } = await mcp.listTools();
const tools: Anthropic.Beta.BetaTool[] = mcpTools.map((t) => ({
  name: t.name,
  description: t.description ?? "",
  input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
}));

async function callTool(name: string, input: unknown): Promise<{ text: string; is_error: boolean }> {
  const res = await mcp.callTool({ name, arguments: input as Record<string, unknown> });
  const text = (res.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");
  return { text, is_error: res.isError === true };
}

if (flag("offline")) {
  // Every routing number a case expects must exist in the dataset, so a failure means the model, not the case.
  let bad = 0;
  for (const c of cases) {
    for (const r of [...(c.expect_in_answer ?? []), ...(c.expect_any ?? [])].flatMap(nineDigit)) {
      const { text } = await callTool("check_routing_number", { routing_number: r });
      if (!JSON.parse(text).branch) {
        bad++;
        console.log(`✗ ${c.id}: ${r} is not in the dataset`);
      }
    }
    for (const t of c.must_call) if (!mcpTools.some((m) => m.name === t)) { bad++; console.log(`✗ ${c.id}: no tool named ${t}`); }
  }
  console.log(bad ? `${bad} problem(s) in ${cases.length} cases` : `All ${cases.length} cases check out against the dataset and the tools.`);
  await mcp.close();
  process.exit(bad ? 1 : 0);
}

const client = new Anthropic();
const price = PRICES[MODEL] ?? PRICES["claude-opus-5-5"];
let spent = 0;
const results: Result[] = [];

for (const c of cases) {
  if (spent > MAX_COST) {
    console.log(`Stopping: estimated spend $${spent.toFixed(2)} passed --max-cost ${MAX_COST}.`);
    break;
  }
  const started = Date.now();
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: c.question }];
  const calls: Call[] = [];
  let answer = "";
  let stop: string | null = null;
  let inTok = 0;
  let outTok = 0;
  const servedBy = new Set<string>();
  let error: string | undefined;

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        system: SYSTEM,
        tools,
        messages,
        output_config: { effort: EFFORT },
        // Server-side fallback on a refusal; which model answered is recorded per case.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      servedBy.add(response.model);
      inTok += response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0);
      outTok += response.usage.output_tokens;
      stop = response.stop_reason;
      // Append the whole content (thinking blocks included), never just the text.
      messages.push({ role: "assistant", content: response.content });
      if (response.stop_reason !== "tool_use") {
        answer = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
        break;
      }
      const toolResults: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        const { text, is_error } = await callTool(block.name, block.input);
        calls.push({ name: block.name, input: block.input, result: text, is_error });
        toolResults.push({ type: "tool_result", tool_use_id: block.id, content: text, is_error });
      }
      // All results for one turn go back in a single user message.
      messages.push({ role: "user", content: toolResults });
    }
  } catch (e) {
    if (e instanceof Anthropic.CredentialsError || e instanceof Anthropic.AuthenticationError) {
      console.error("No working credentials. Run `ant auth login` or set ANTHROPIC_API_KEY, then try again.");
      await mcp.close();
      process.exit(2);
    } else if (e instanceof Anthropic.RateLimitError) error = "rate limited";
    else if (e instanceof Anthropic.APIError) error = `API ${e.status}: ${e.message}`;
    else throw e;
  }

  const cost = (inTok * price[0] + outTok * price[1]) / 1e6;
  spent += cost;
  const called = new Set(calls.map((x) => x.name));
  const seen = new Set([...calls.flatMap((x) => nineDigit(x.result)), ...nineDigit(c.question)]);
  const invented = nineDigit(answer).filter((n) => !seen.has(n));
  const g = {
    tools: c.must_call.length === 0 || c.must_call.some((t) => called.has(t)),
    facts: (c.expect_in_answer ?? []).every((s) => has(answer, s)),
    any: !c.expect_any || c.expect_any.some((s) => has(answer, s)),
    grounded: invented.length === 0,
  };
  const pass = !error && stop !== "refusal" && g.tools && g.facts && g.any && g.grounded;
  results.push({ ...c, pass, grades: g, invented, error, stop_reason: stop, served_by: [...servedBy], calls, answer, input_tokens: inTok, output_tokens: outTok, cost_usd: Number(cost.toFixed(5)), ms: Date.now() - started });
  console.log(`${pass ? "✓" : "✗"} ${c.id.padEnd(28)} tools=${calls.map((x) => x.name).join(",") || "-"}${invented.length ? ` INVENTED=${invented.join(",")}` : ""}${error ? ` ERROR=${error}` : ""}`);
}
await mcp.close();

// Summary
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "-");
const done = results.length;
const by = (key: keyof Grades) => results.filter((r) => r.grades[key]).length;
const cats = [...new Set(results.map((r) => r.category))];
const ms = results.map((r) => r.ms).sort((a, b) => a - b);
const lines = [
  `# Eval run: ${MODEL}, effort ${EFFORT}`,
  "",
  `${new Date().toISOString().slice(0, 16)}Z, ${done} cases, bd-bank-routing ${JSON.parse(readFileSync(path.join(root, "node_modules/bd-bank-routing/package.json"), "utf8")).version}`,
  "",
  "| Measure | Result |",
  "|---|---|",
  `| Passed (all checks) | ${results.filter((r) => r.pass).length}/${done} (${pct(results.filter((r) => r.pass).length, done)}) |`,
  `| Right tool called | ${pct(by("tools"), done)} |`,
  `| Expected facts in answer | ${pct(results.filter((r) => r.grades.facts && r.grades.any).length, done)} |`,
  `| Grounded (no invented routing numbers) | ${pct(by("grounded"), done)} |`,
  `| Tool calls per case (mean) | ${(results.reduce((s, r) => s + r.calls.length, 0) / Math.max(done, 1)).toFixed(1)} |`,
  `| Latency per case (median) | ${((ms[Math.floor(ms.length / 2)] ?? 0) / 1000).toFixed(1)} s |`,
  `| Estimated cost (total) | $${spent.toFixed(2)} |`,
  "",
  "| Category | Passed |",
  "|---|---|",
  ...cats.map((cat) => {
    const rs = results.filter((r) => r.category === cat);
    return `| ${cat} | ${rs.filter((r) => r.pass).length}/${rs.length} |`;
  }),
  "",
  ...(results.some((r) => !r.pass) ? ["## Failures", "", ...results.filter((r) => !r.pass).map((r) => `- **${r.id}**: ${Object.entries(r.grades).filter(([, v]) => !v).map(([k]) => k).join(", ") || r.error || r.stop_reason}${r.invented.length ? ` (invented ${r.invented.join(", ")})` : ""}`)] : []),
];
const outDir = path.join(here, "results");
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
writeFileSync(path.join(outDir, `${stamp}-${MODEL}.json`), JSON.stringify({ model: MODEL, effort: EFFORT, results }, null, 1));
writeFileSync(path.join(outDir, `${stamp}-${MODEL}.md`), lines.join("\n") + "\n");
console.log("\n" + lines.join("\n"));
