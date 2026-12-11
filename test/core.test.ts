import { describe, expect, it } from "vitest";
import { checkRouting, explainRouting, findBranches, listBanks, matchBanks } from "../src/core.js";

describe("checkRouting", () => {
  it("accepts a real branch and names it", () => {
    const r = checkRouting("225150135");
    expect(r.ok_to_pay).toBe(true);
    expect(r.branch).toMatchObject({ bank_name: "CITY BANK PLC", district: "CHATTOGRAM" });
  });
  it("catches a stored bank name that belongs to another bank", () => {
    const r = checkRouting("225150135", "CITIBANK N.A");
    expect(r.ok_to_pay).toBe(false);
    expect(r.problems.join(" ")).toMatch(/disagrees/);
  });
  it("does not flag a legal-form difference as a mismatch", () => {
    expect(checkRouting("225150135", "THE CITY BANK LIMITED").ok_to_pay).toBe(true);
  });
  it("refuses a settlement endpoint and a bank that cannot receive salaries", () => {
    const r = checkRouting("025270002");
    expect(r.ok_to_pay).toBe(false);
    expect(r.problems.join(" ")).toMatch(/settlement endpoint/);
    expect(r.problems.join(" ")).toMatch(/cannot receive a salary/);
  });
  it("explains unknown and malformed numbers without guessing", () => {
    expect(checkRouting("225150136").problems[0]).toMatch(/not a known branch/);
    expect(checkRouting("999150135").problems[0]).toMatch(/prefix 999/);
    expect(checkRouting("22515013").problems[0]).toMatch(/nine digits/);
  });
});

describe("explainRouting", () => {
  it("splits the nine digits into bank, district, branch and check digit", () => {
    const r = explainRouting("225150135");
    expect(r.parts).toMatchObject({
      bank_code: { value: "225", bank_name: "CITY BANK PLC" },
      district_code: { value: "15", district: "CHATTOGRAM" },
      branch_code: { value: "013" },
      check_digit: { value: "5" },
    });
  });
  it("rejects anything that isn't nine digits", () => {
    expect(explainRouting("12345").valid_format).toBe(false);
  });
});

describe("findBranches", () => {
  it("finds a branch by bank name and branch text", () => {
    const r = findBranches({ bank: "City Bank", branch_name: "Agrabad" });
    expect(r.branches.map((b) => b.routing_number)).toEqual(["225150135"]);
  });
  it("accepts a three-digit bank code and a district", () => {
    const r = findBranches({ bank: "090", district: "Sylhet" });
    expect(r.total_matches).toBeGreaterThan(5);
    expect(r.branches.every((b) => b.district === "SYLHET" && b.routing_number.startsWith("090"))).toBe(true);
  });
  it("asks which bank when a name matches several", () => {
    const r = findBranches({ bank: "Islami" });
    expect(r.found).toBe(false);
    expect(r.candidate_banks!.length).toBeGreaterThan(3);
  });
  it("says so instead of guessing when nothing matches", () => {
    expect(findBranches({ bank: "City Bank", branch_name: "Mars Colony" }).found).toBe(false);
    expect(findBranches({ bank: "DBBL" }).found).toBe(false);
  });
  it("caps the list and says it was cut", () => {
    const r = findBranches({ bank: "Sonali Bank", limit: 5 });
    expect(r.branches).toHaveLength(5);
    expect(r.truncated).toBe(true);
  });
});

describe("listBanks and matchBanks", () => {
  it("lists 63 institutions, two of which cannot receive salaries", () => {
    const all = listBanks().banks;
    expect(all).toHaveLength(63);
    expect(all.filter((b) => !b.can_receive_salary).map((b) => b.bank_code).sort()).toEqual(["025", "405"]);
    expect(listBanks(true).banks).toHaveLength(61);
  });
  it("matches a bank ignoring PLC, Limited and The", () => {
    expect(matchBanks("the city bank limited").map((b) => b.code)).toEqual(["225"]);
  });
});
