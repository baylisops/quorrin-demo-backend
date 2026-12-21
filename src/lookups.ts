// The four read-only lookups the MCP server offers. Pure functions over the made-up reference data.
// Each returns the same shape the skill's trace format uses, so the demo page can replay a live run
// with the code it uses for recorded runs.

import {
  AGREEMENTS,
  CHECK_TEXT,
  CUSTOMERS,
  FLOOR_PCT,
  LIMITS,
  PARTS,
  STALE_BEFORE,
  TODAY,
  TOP_ROLE,
} from "./reference.js";
import type { Outcome } from "./types.js";

// What each check gives when it is the first one that applies: the result and the role it goes to.
// The model copies "result" and "goes_to" from this table. Without it the rules name the checks but
// not what each one leads to, so the model has to guess the wording ("Route" for "Flag", "Sales rep"
// for "Requester"). The reference calculation in engine.ts holds the same facts in its own table and
// in decide(). That file is pinned to the demo page's copy, so the table is written out here, and a
// test checks it against the reference's answer for every one of the 43 test requests.
const FIXED_OUTCOMES: { check: number; result: Outcome; goes_to: string }[] = [
  { check: 1, result: "Route", goes_to: "Trade Compliance" },
  { check: 2, result: "Flag", goes_to: "Requester" },
  { check: 3, result: "Flag", goes_to: "Requester" },
  { check: 4, result: "Flag", goes_to: "Requester" },
  { check: 5, result: "Flag", goes_to: "Pricing Analyst" },
  { check: 6, result: "Flag", goes_to: "Pricing Manager" },
];

// Every role a request can go to, spelled the way the reference calculation spells it.
export const ROLES = ["Trade Compliance", "Requester", ...LIMITS.map((l) => l.role), TOP_ROLE];

// Checks 7 and 9 depend on the discount, so they are written with the same limits the reference uses.
export function outcomeByCheck(): { check: number; result: string; goes_to: string }[] {
  const lowest = LIMITS[0]?.role ?? "";
  const highest = LIMITS.at(-1);
  return [
    ...FIXED_OUTCOMES,
    {
      check: 7,
      result: "Route",
      // Written as a percent, not "0.30": the model repeats this wording in its next step, and the
      // server reads a number with two decimals there as a price.
      goes_to: `${highest?.role ?? ""}. ${TOP_ROLE} instead when the discount is over ${highest?.upToPct ?? 0}%`,
    },
    { check: 8, result: "Recommend", goes_to: lowest },
    {
      check: 9,
      result: `Recommend when it goes to the ${lowest}. Route when it goes to any other role`,
      goes_to: "The role whose discount limit covers the discount. See discount_limits",
    },
  ];
}

export function getRules() {
  return {
    data_note: "Made-up rules for Quorrin Interconnect, a fictional company.",
    today: TODAY,
    margin_floor: FLOOR_PCT / 100,
    book_price_is_stale_before: STALE_BEFORE,
    quantity_breaks: { "1-99": "book_price_qty_1_99", "100-499": "book_price_qty_100_499", "500+": "book_price_qty_500_plus" },
    definitions: {
      discount: "1 - requested unit price / book price at the request's quantity break",
      margin: "(requested unit price - standard cost) / requested unit price",
      agreement_price: "book price at the quantity break x (1 - agreement discount), rounded to cents",
      active_agreement: "same customer ID, same product family as the part, and today on or between start and end dates",
    },
    discount_limits: {
      ...Object.fromEntries(LIMITS.map((l) => [l.role, l.upToPct / 100])),
      [TOP_ROLE]: "over 0.30",
    },
    checks_in_order: Object.entries(CHECK_TEXT).map(([n, text]) => ({ check: Number(n), text })),
    outcome_by_check: outcomeByCheck(),
    roles: ROLES,
    edge_rules: [
      "Check 1 comes before everything else, even when the request is incomplete or the customer is unknown.",
      "Checks 1 to 5 decide whether a request can be priced at all. If one applies, no discount or margin is worked.",
      "Check 6: do not choose between the agreements. The Pricing Manager decides.",
      "Check 7: goes to the Pricing Director, or to the Vice President if the discount is over 30%.",
      "A margin exactly at the floor passes. A margin below it fails, even when it rounds to the floor.",
      "A discount exactly at a limit belongs to the lower approver.",
      "The margin floor applies inside an agreement too. Check 7 comes before check 8.",
      "An expired agreement is not an agreement.",
    ],
  };
}

export function getPart(partNumber: string) {
  const p = PARTS.find((part) => part.pn === partNumber);
  return {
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
  };
}

export function getCustomer(customerId: string) {
  const c = CUSTOMERS.find((customer) => customer.id === customerId);
  return {
    found: Boolean(c),
    row: c ? { customer_id: c.id, customer_name: c.name, customer_type: c.type } : null,
  };
}

export function getAgreements(customerId: string, productFamily: string) {
  const pair = AGREEMENTS.filter((a) => a.customer === customerId && a.family === productFamily);
  const active = (a: (typeof pair)[number]) => a.start <= TODAY && TODAY <= a.end;
  return {
    rows: pair.map((a) => ({
      agreement_id: a.id,
      customer_id: a.customer,
      product_family: a.family,
      agreement_discount: a.discountPct / 100,
      start_date: a.start,
      end_date: a.end,
    })),
    active: pair.filter(active).map((a) => a.id),
    expired: pair.filter((a) => !active(a)).map((a) => a.id),
  };
}
