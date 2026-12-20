// The nine checks as plain code, in whole cents so every comparison is exact.
// This is the reference calculation: it produces the expected answer for every test
// and the labelled sample traces. It is not the agent.

import type { Outcome, Trace, TraceStep } from "./types.js";
import {
  AGREEMENTS,
  CHECK_SHORT,
  CHECK_TEXT,
  CUSTOMERS,
  FLOOR_PCT,
  LIMITS,
  PARTS,
  STALE_BEFORE,
  TODAY,
  TOP_ROLE,
  type Agreement,
  type Customer,
  type Part,
} from "./reference.js";

export interface RequestInput {
  id: string;
  date: string;
  customer: string;
  part: string | null;
  quantity: number | null;
  price: number | null; // dollars, two decimals
  note?: string | null;
}

export interface Decision {
  check: number;
  result: Outcome;
  goesTo: string;
  part: Part | null;
  customer: Customer | null;
  active: Agreement[];
  lapsed: Agreement[];
  breakLabel: string | null;
  book: number | null; // cents
  price: number | null; // cents
  agreement: Agreement | null;
  agreementPrice: number | null; // cents
  disc6: number | null; // discount, scaled by 1,000,000
  margin6: number | null; // margin, scaled by 1,000,000
  disc4: number | null; // discount as a percentage with two decimals, scaled by 100: 658 is 6.58%
  margin4: number | null; // margin, the same way. Both are rounded once, from the exact cents.
}

const BASE: Record<number, [Outcome, string]> = {
  1: ["Route", "Trade Compliance"],
  2: ["Flag", "Requester"],
  3: ["Flag", "Requester"],
  4: ["Flag", "Requester"],
  5: ["Flag", "Pricing Analyst"],
  6: ["Flag", "Pricing Manager"],
  7: ["Route", "Pricing Director"],
  8: ["Recommend", "Pricing Analyst"],
};

const idiv = (a: number, b: number) => (a - (a % b)) / b;
const halfUp = (num: number, den: number) => idiv(2 * num + den, 2 * den);
const ratio6 = (num: number, den: number) =>
  (num < 0 ? -1 : 1) * halfUp(Math.abs(num) * 1_000_000, den);
const ratio4 = (num: number, den: number) =>
  (num < 0 ? -1 : 1) * halfUp(Math.abs(num) * 10_000, den);
const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);

export const toCents = (dollars: number) => Math.round(dollars * 100);
export const usd = (cents: number) => `$${idiv(cents, 100)}.${pad2(cents % 100)}`;
// A percentage for display. It takes disc4 or margin4, which were rounded once from the exact cents.
// Rounding the six-decimal value a second time can be a cent of a percent out (46.59498% is 46.59%,
// not 46.60%).
export function pct(x4: number): string {
  const h = Math.abs(x4);
  return `${x4 < 0 && h > 0 ? "-" : ""}${idiv(h, 100)}.${pad2(h % 100)}%`;
}

function approverFor(disc6: number): string {
  for (const limit of LIMITS) if (disc6 <= limit.upToPct * 10_000) return limit.role;
  return TOP_ROLE;
}

export function decide(req: RequestInput): Decision {
  const part = req.part ? (PARTS.find((p) => p.pn === req.part) ?? null) : null;
  const customer = CUSTOMERS.find((c) => c.id === req.customer) ?? null;
  const d: Decision = {
    check: 0,
    result: "Flag",
    goesTo: "",
    part,
    customer,
    active: [],
    lapsed: [],
    breakLabel: null,
    book: null,
    price: null,
    agreement: null,
    agreementPrice: null,
    disc6: null,
    margin6: null,
    disc4: null,
    margin4: null,
  };
  const done = (check: number, result?: Outcome, goesTo?: string): Decision => {
    const base = BASE[check];
    d.check = check;
    d.result = result ?? base?.[0] ?? "Route";
    d.goesTo = goesTo ?? base?.[1] ?? "";
    return d;
  };
  if (part && part.exportControlled) return done(1);
  if (!part) return done(2);
  const pair = AGREEMENTS.filter((a) => a.customer === req.customer && a.family === part.family);
  d.active = pair.filter((a) => a.start <= TODAY && TODAY <= a.end);
  d.lapsed = pair.filter((a) => !(a.start <= TODAY && TODAY <= a.end));
  if (!customer) return done(3);
  if (req.quantity === null || req.price === null || req.quantity <= 0 || req.price <= 0)
    return done(4);
  if (part.eff < STALE_BEFORE) return done(5);
  const price = toCents(req.price);
  const book = req.quantity >= 500 ? part.b3 : req.quantity >= 100 ? part.b2 : part.b1;
  d.breakLabel = req.quantity >= 500 ? "500+" : req.quantity >= 100 ? "100-499" : "1-99";
  d.book = book;
  d.price = price;
  d.disc6 = ratio6(book - price, book);
  d.margin6 = ratio6(price - part.cost, price);
  d.disc4 = ratio4(book - price, book);
  d.margin4 = ratio4(price - part.cost, price);
  const only = d.active.length === 1 ? (d.active[0] ?? null) : null;
  if (only) {
    d.agreement = only;
    d.agreementPrice = halfUp(book * (100 - only.discountPct), 100);
  }
  if (d.active.length > 1) return done(6);
  if (d.margin6 < FLOOR_PCT * 10_000)
    return done(7, "Route", d.disc6 > 300_000 ? TOP_ROLE : "Pricing Director");
  if (only && d.agreementPrice !== null && price >= d.agreementPrice) return done(8);
  const who = approverFor(d.disc6);
  return done(9, who === "Pricing Analyst" ? "Recommend" : "Route", who);
}

const LIMIT_PHRASE: Record<string, string> = {
  "Pricing Analyst": "within the Pricing Analyst limit of 10%",
  "Pricing Manager": "over 10% and within the Pricing Manager limit of 20%",
  "Pricing Director": "over 20% and within the Pricing Director limit of 30%",
  "Vice President": "over 30%, so it goes to the Vice President",
};

const NEXT: Record<number, string> = {
  1: "Trade Compliance reviews the part before any price work.",
  2: "Requester confirms the part number and resubmits.",
  3: "Requester confirms the customer ID and resubmits.",
  4: "Requester supplies the missing field and resubmits.",
  5: "Pricing Analyst refreshes the book price, then the request is reviewed again.",
  6: "Pricing Manager decides which agreement applies, then the request is reviewed again.",
  8: "Pricing Analyst confirms and approves, or declines.",
};

export function explain(req: RequestInput, d: Decision): { why: string; next: string } {
  const p = d.part;
  const c = d.check;
  const price = d.price ?? 0;
  const margin = d.margin4 === null ? "" : pct(d.margin4);
  const agr = d.agreement;
  const agrPrice = d.agreementPrice === null ? "" : usd(d.agreementPrice);
  let why = "";
  if (c === 1)
    why = `${req.part} is export-controlled, so it goes to Trade Compliance before any other check or any price work.`;
  else if (c === 2)
    why = req.part
      ? `Part number ${req.part} is not in the price book.`
      : "The request gives no exact part number.";
  else if (c === 3)
    why = `Customer ID ${req.customer} is not in the customer list, so the request is not priced.`;
  else if (c === 4) {
    const miss: string[] = [];
    if (req.quantity === null) miss.push("quantity");
    if (req.price === null) miss.push("requested unit price");
    why = `The request has no ${miss.join(" or ")}.`;
  } else if (c === 5)
    why = `The book price for ${req.part} took effect on ${p?.eff}, more than 12 months before ${TODAY}.`;
  else if (c === 6)
    why = `Agreements ${d.active.map((a) => a.id).join(" and ")} are both active for ${req.customer} and ${p?.family}.`;
  else if (c === 7) {
    why = `Margin at ${usd(price)} is ${margin}, below the ${FLOOR_PCT}% floor.`;
    if (agr && d.agreementPrice !== null && price >= d.agreementPrice)
      why += ` The floor applies even though the price is at or above the ${agr.id} agreement price of ${agrPrice}.`;
  } else if (c === 8) {
    why = `Requested unit price ${usd(price)} is at or above the ${agr?.id} agreement price of ${agrPrice}, and margin ${margin} is at or above the ${FLOOR_PCT}% floor.`;
  } else {
    why = `Discount ${pct(d.disc4 ?? 0)} is ${LIMIT_PHRASE[d.goesTo] ?? ""}; margin ${margin} is at or above the ${FLOOR_PCT}% floor.`;
    if (agr) why += ` The price is below the ${agr.id} agreement price of ${agrPrice}.`;
    for (const a of d.lapsed)
      why += ` Agreement ${a.id} expired on ${a.end}, so it does not apply.`;
  }
  const next =
    NEXT[c] ??
    (c === 7
      ? `${d.goesTo} decides whether to approve a price below the floor.`
      : d.result === "Recommend"
        ? "Pricing Analyst confirms and approves, or declines."
        : `${d.goesTo} decides whether to approve.`);
  return { why, next };
}

// Builds a sample trace in trace format 1.0 from the reference calculation.
// Every run field that only a real run can have (model, times) stays null.
export function buildSampleTrace(req: RequestInput): Trace {
  const d = decide(req);
  const p = d.part;
  const c = d.check;
  const steps: TraceStep[] = [];
  const add = (step: Omit<TraceStep, "n">) =>
    steps.push({ ...step, n: steps.length + 1 } as TraceStep);
  const hasQty = req.quantity !== null;
  const hasPrice = req.price !== null;

  add({
    type: "read_request",
    caption: "Read the request",
    source: null,
    inputs: {
      request_id: req.id,
      customer_id: req.customer,
      part_number: req.part,
      quantity: req.quantity,
      requested_unit_price: req.price,
    },
    outputs: { quantity_present: hasQty, price_present: hasPrice },
  });
  add({
    type: "lookup",
    caption: "Read the rules",
    source: { kind: "file", name: "reference/rules.md" },
    inputs: {},
    outputs: {
      today: TODAY,
      margin_floor: 0.3,
      discount_limits: {
        "Pricing Analyst": 0.1,
        "Pricing Manager": 0.2,
        "Pricing Director": 0.3,
        "Vice President": "over 0.30",
      },
    },
  });
  add({
    type: "lookup",
    caption: "Checked the price book",
    source: { kind: "file", name: "reference/price-book.csv" },
    inputs: { part_number: req.part },
    outputs: {
      found: Boolean(p),
      row: p
        ? {
            part_number: p.pn,
            description: p.desc,
            product_family: p.family,
            standard_cost: p.cost / 100,
            book_price_qty_1_99: p.b1 / 100,
            book_price_qty_100_499: p.b2 / 100,
            book_price_qty_500_plus: p.b3 / 100,
            book_price_effective_date: p.eff,
            export_controlled: p.exportControlled ? "Yes" : "No",
          }
        : null,
    },
  });
  add({
    type: "lookup",
    caption: "Checked the customer list",
    source: { kind: "file", name: "reference/customers.csv" },
    inputs: { customer_id: req.customer },
    outputs: {
      found: Boolean(d.customer),
      row: d.customer
        ? {
            customer_id: d.customer.id,
            customer_name: d.customer.name,
            customer_type: d.customer.type,
          }
        : null,
    },
  });
  if (p) {
    const rows = AGREEMENTS.filter((a) => a.customer === req.customer && a.family === p.family).map(
      (a) => ({
        agreement_id: a.id,
        customer_id: a.customer,
        product_family: a.family,
        agreement_discount: a.discountPct / 100,
        start_date: a.start,
        end_date: a.end,
      }),
    );
    const pair = AGREEMENTS.filter((a) => a.customer === req.customer && a.family === p.family);
    add({
      type: "lookup",
      caption: "Pulled the customer's agreements",
      source: { kind: "file", name: "reference/agreements.csv" },
      inputs: { customer_id: req.customer, product_family: p.family },
      outputs: {
        rows,
        active: pair.filter((a) => a.start <= TODAY && TODAY <= a.end).map((a) => a.id),
        expired: pair.filter((a) => !(a.start <= TODAY && TODAY <= a.end)).map((a) => a.id),
      },
    });
  }
  const evidence = (n: number): string => {
    if (n === 1)
      return p
        ? `export_controlled is ${p.exportControlled ? "Yes" : "No"}`
        : "part not found, so there is no export flag to read";
    if (n === 2)
      return p
        ? "part number found in the price book"
        : req.part
          ? `no row for part number ${req.part}`
          : "no exact part number in the request";
    if (n === 3)
      return d.customer
        ? `customer ${req.customer} found`
        : `no row for customer ID ${req.customer}`;
    if (n === 4)
      return hasQty && hasPrice
        ? "quantity and requested unit price are both numbers"
        : "a required field is missing";
    if (n === 5)
      return `effective date ${p?.eff} is ${p && p.eff < STALE_BEFORE ? "before" : "on or after"} ${STALE_BEFORE}`;
    if (n === 6) return `${d.active.length} active agreement${d.active.length === 1 ? "" : "s"}`;
    if (n === 7) return `margin ${pct(d.margin4 ?? 0)} against a floor of ${FLOOR_PCT}%`;
    if (n === 8)
      return d.agreement && d.agreementPrice !== null && d.price !== null
        ? `requested ${usd(d.price)} against agreement price ${usd(d.agreementPrice)}`
        : "no active agreement";
    return `discount ${pct(d.disc4 ?? 0)} falls to the ${d.goesTo}`;
  };
  const check = (n: number) => {
    const applies = n === c;
    const short = (CHECK_SHORT[n] ?? "").toLowerCase();
    add({
      type: "check",
      caption:
        n < 9
          ? `Rule ${n}: ${short}? ${applies ? "Yes" : "No"}`
          : `Rule 9: discount limit. Goes to ${d.goesTo}`,
      check: n,
      rule: CHECK_TEXT[n] ?? "",
      applies,
      evidence: evidence(n),
    });
  };
  for (let n = 1; n <= Math.min(c, 5); n++) check(n);
  if (c > 5 && p) {
    add({
      type: "calculation",
      caption: "Worked the numbers",
      inputs: {
        quantity: req.quantity,
        requested_unit_price: req.price,
        standard_cost: p.cost / 100,
      },
      outputs: {
        quantity_break: d.breakLabel,
        book_price: (d.book ?? 0) / 100,
        discount: (d.disc6 ?? 0) / 1_000_000,
        margin: (d.margin6 ?? 0) / 1_000_000,
        agreement_price: d.agreementPrice === null ? null : d.agreementPrice / 100,
      },
    });
    for (let n = 6; n <= c; n++) check(n);
    add({
      type: "verify",
      caption: "Re-checked the numbers",
      outputs: {
        price_book_row_matches: true,
        discount_recomputed: (d.disc6 ?? 0) / 1_000_000,
        margin_recomputed: (d.margin6 ?? 0) / 1_000_000,
        no_earlier_check_applies: true,
      },
    });
  }
  const { why, next } = explain(req, d);
  return {
    trace_version: "1.0",
    run: {
      run_id: `${req.id}_sample`,
      skill: "reviewing-special-price-requests",
      skill_version: "v1",
      run_number: null,
      surface: "Sample built from the reference calculation, not a recorded run",
      model: null,
      started_at: null,
      ended_at: null,
      duration_s: null,
      data_note: "Made-up data for Quorrin Interconnect, a fictional company.",
    },
    request: {
      request_id: req.id,
      request_date: req.date,
      customer_id: req.customer,
      part_number: req.part,
      quantity: req.quantity,
      requested_unit_price: req.price,
      note: req.note ?? null,
    },
    steps,
    outcome: {
      result: d.result,
      goes_to: d.goesTo,
      deciding_check: c,
      rule: CHECK_TEXT[c] ?? "",
      why,
      next_step: next,
    },
    approval: {
      kind: d.result === "Flag" ? "resolve" : "approve",
      approver_role: d.goesTo,
      status: "waiting",
      decided_by: null,
      decided_at: null,
    },
  };
}
