// End to end: start the built server over stdio, as an MCP client would.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let client: Client;
beforeAll(async () => {
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["dist/server.js"] }));
});
afterAll(async () => client?.close());

describe("MCP server", () => {
  it("offers four read-only tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["check_routing_number", "explain_routing_number", "find_branches", "list_banks"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });
  it("answers a tool call with JSON text", async () => {
    const res = await client.callTool({ name: "check_routing_number", arguments: { routing_number: "225150135" } });
    const text = (res.content as { type: string; text: string }[])[0].text;
    expect(JSON.parse(text)).toMatchObject({ ok_to_pay: true, branch: { bank_name: "CITY BANK PLC" } });
  });
});
