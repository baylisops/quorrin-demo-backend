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
