#!/usr/bin/env node
// MCP server (stdio) over the bd-bank-routing dataset. Read-only: every tool
// only looks things up, so a client can allow them without asking each time.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { checkRouting, explainRouting, findBranches, listBanks } from "./core.js";

const server = new McpServer({ name: "bd-bank-routing", version: "0.1.1" });
const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 1) }] });
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

server.registerTool(
  "check_routing_number",
  {
    title: "Check a routing number before paying into it",
    description:
      "Checks a nine-digit Bangladeshi BEFTN routing number: whether it is a known branch, which bank and branch it belongs to, " +
      "whether a salary can actually be paid into it (settlement endpoints and some institutions cannot receive one), and, " +
      "if you pass the bank name stored alongside it, whether that name matches the bank the number belongs to. " +
      "Use this whenever someone asks if a routing number is right, valid, or safe to pay into.",
    inputSchema: {
      routing_number: z.string().describe("The nine-digit routing number, digits only."),
      bank_name: z.string().optional().describe("The bank name stored with the number, if there is one, to check they agree."),
    },
    annotations: readOnly,
  },
  async ({ routing_number, bank_name }) => json(checkRouting(routing_number, bank_name)),
);

server.registerTool(
  "explain_routing_number",
  {
    title: "Explain what the digits of a routing number mean",
    description:
      "Breaks a nine-digit routing number into its parts: bank code (digits 1-3), district code (4-5), branch code (6-8) " +
      "and check digit (9), with the bank and district each part points to. Use this when someone asks what a routing " +
      "number means or how to read one. To decide whether money can be paid into it, use check_routing_number.",
    inputSchema: { routing_number: z.string().describe("The nine-digit routing number, digits only.") },
    annotations: readOnly,
  },
  async ({ routing_number }) => json(explainRouting(routing_number)),
);

server.registerTool(
  "find_branches",
  {
    title: "Find a bank's branches and their routing numbers",
    description:
      "Finds the branches of one bank, optionally in one district and/or with a name containing some text, and returns each " +
      "branch's routing number. The bank can be its name, e.g. \"City Bank\" (abbreviations such as DBBL are not recognised), " +
      "or its three-digit bank code. Use this whenever someone needs a routing number for a bank and branch. Never state a routing number that " +
      "this tool or check_routing_number did not return.",
    inputSchema: {
      bank: z.string().describe("Bank name, e.g. \"Dutch-Bangla Bank\", or its three-digit code, e.g. \"090\"."),
      district: z.string().optional().describe("District name in English, e.g. \"Chattogram\" or \"Dhaka\"."),
      branch_name: z.string().optional().describe("Text the branch name contains, e.g. \"Agrabad\"."),
      limit: z.number().int().min(1).max(50).optional().describe("Most branches to return (default 20)."),
    },
    annotations: readOnly,
  },
  async (args) => json(findBranches(args)),
);

server.registerTool(
  "list_banks",
  {
    title: "List the banks in the dataset",
    description:
      "Lists every bank and financial institution in the dataset with its three-digit code, its branch count and whether it can " +
      "receive a salary payment. Use this to find a bank's exact name or code, or to answer which banks exist.",
    inputSchema: { payable_only: z.boolean().optional().describe("Only banks that can receive a salary payment.") },
    annotations: readOnly,
  },
  async ({ payable_only }) => json(listBanks(payable_only ?? false)),
);

await server.connect(new StdioServerTransport());
