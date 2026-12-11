// The logic behind the MCP tools, kept free of MCP so it can be unit-tested.
// Every routing number this returns comes from the bd-bank-routing dataset;
// nothing here makes one up.
import { banks, bank as bankByCode, branches, check, datasetVersion, districtOf, isSettlementEndpoint, lookup } from "bd-bank-routing";
import type { Bank, Branch } from "bd-bank-routing";

/** Words naming a company's legal form, not which company it is. */
const FORM_WORDS = /\b(the|limited|ltd|plc|company|co|incorporated|inc|bank)\b\.?/gi;
const norm = (s: string) => s.toLowerCase().replace(FORM_WORDS, " ").replace(/[^a-z0-9]+/g, " ").trim();

export const DATASET = { generated: datasetVersion(), source: "https://github.com/MdHRShohel/bd-bank-routing" };

function branchOut(b: Branch) {
  return {
    routing_number: b.routing,
    branch_name: b.name,
    bank_name: b.bankName,
    bank_code: b.bankCode,
    district: b.district,
    bank_can_receive_salary: b.payable,
    settlement_endpoint: isSettlementEndpoint(b.name),
  };
}

/** Is this routing number safe to pay a salary into, and does it match the stored bank name? */
export function checkRouting(routing: string, bankName?: string) {
  const c = check(routing, bankName ?? null);
  return {
    routing_number: c.routing,
    ok_to_pay: c.ok,
    problems: c.problems,
    branch: c.branch ? branchOut(c.branch) : null,
    dataset: DATASET,
  };
}

/** What each part of a nine-digit routing number means. */
export function explainRouting(routing: string) {
  const r = String(routing ?? "").trim();
  if (!/^\d{9}$/.test(r)) return { routing_number: r, valid_format: false, note: "A Bangladeshi BEFTN routing number has exactly nine digits.", dataset: DATASET };
  const bankCode = r.slice(0, 3);
  const b = bankByCode(bankCode);
  const br = lookup(r);
  return {
    routing_number: r,
    valid_format: true,
    parts: {
      bank_code: { digits: "1-3", value: bankCode, bank_name: b?.name ?? null },
      district_code: { digits: "4-5", value: r.slice(3, 5), district: districtOf(r) },
      branch_code: { digits: "6-8", value: r.slice(5, 8) },
      check_digit: { digits: "9", value: r.slice(8) },
    },
    known_branch: br ? branchOut(br) : null,
    note: br ? undefined : "The format is valid, but this number is not a known branch in the dataset.",
    dataset: DATASET,
  };
}

/** Banks whose name or code matches the query, best match first. */
export function matchBanks(query: string): Bank[] {
  const q = String(query ?? "").trim();
  if (/^\d{3}$/.test(q)) {
    const b = bankByCode(q);
    return b ? [b] : [];
  }
  const nq = norm(q);
  if (!nq) return [];
  const all = banks();
  const exact = all.filter((b) => norm(b.name) === nq);
  if (exact.length) return exact;
  const words = nq.split(" ");
  return all.filter((b) => {
    const nb = norm(b.name);
    return words.every((w) => nb.split(" ").includes(w)) || nb.includes(nq);
  });
}

/** Branches of one bank, optionally narrowed by district and branch name. */
export function findBranches(input: { bank: string; district?: string; branch_name?: string; limit?: number }) {
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);
  const matches = matchBanks(input.bank);
  if (matches.length === 0) {
    return { found: false, reason: `No bank in the dataset matches "${input.bank}". Use list_banks to see every bank.`, branches: [], dataset: DATASET };
  }
  if (matches.length > 1) {
    return {
      found: false,
      reason: `"${input.bank}" matches more than one bank. Ask which one, or call again with the bank code.`,
      candidate_banks: matches.map((b) => ({ bank_code: b.code, bank_name: b.name })),
      branches: [],
      dataset: DATASET,
    };
  }
  const b = matches[0];
  const district = input.district ? input.district.trim().toUpperCase().replace(/\s+/g, "_") : null;
  const name = input.branch_name ? norm(input.branch_name) : null;
  const hits = branches(b.code).filter(
    (br) => (!district || br.district === district) && (!name || norm(br.name).includes(name)),
  );
  return {
    found: hits.length > 0,
    bank: { bank_code: b.code, bank_name: b.name, can_receive_salary: b.payable, source: b.source },
    total_matches: hits.length,
    branches: hits.slice(0, limit).map(branchOut),
    truncated: hits.length > limit,
    reason: hits.length ? undefined : "No branch of this bank matches that district and name in the dataset. Do not guess a routing number.",
    dataset: DATASET,
  };
}

/** Every bank, with its code and whether it can receive salaries. */
export function listBanks(payableOnly = false) {
  return {
    banks: banks({ payableOnly }).map((b) => ({
      bank_code: b.code,
      bank_name: b.name,
      can_receive_salary: b.payable,
      reason_if_not: b.payableReason ?? undefined,
      branches: b.branches.length,
    })),
    dataset: DATASET,
  };
}
