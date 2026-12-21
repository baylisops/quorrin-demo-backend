// What "verified" means for a live run. Everything here is plain code comparing the model's answer
// and the API's own record of its tool calls with this server's reference data and calculation.
// A run is verified only if every check below passes.

import { decide, type Decision, type RequestInput } from "./engine.js";
import { getAgreements, getCustomer, getPart, getRules } from "./lookups.js";
import type { Outcome, TraceStep } from "./types.js";

export interface ModelAnswer {
  result: Outcome;
  goes_to: string;
  deciding_check: number;
  why: string;
  next_step: string;
  checks: { check: number; applies: boolean; evidence: string }[];
  numbers: Record<string, unknown> | null;
}

// Compares two JSON values without caring about key order.
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export type ToolName = "get_rules" | "get_part" | "get_customer" | "get_agreements";

// The lookups a request's right answer depends on, with the input each must have been called with and
// what it must have returned. Not every request needs all four: an export-controlled part is decided
// by the rules and the price-book row alone, so a run that stops there is doing the right thing.
export function neededLookups(r: RequestInput, d: Decision): { tool: ToolName; input: Record<string, unknown>; output: unknown }[] {
  const needed: { tool: ToolName; input: Record<string, unknown>; output: unknown }[] = [{ tool: "get_rules", input: {}, output: getRules() }];
  if (r.part !== null) needed.push({ tool: "get_part", input: { part_number: r.part }, output: getPart(r.part) });
  // The customer matters from check 3 on, the agreements from check 6 on.
  if (d.check >= 3) needed.push({ tool: "get_customer", input: { customer_id: r.customer }, output: getCustomer(r.customer) });
  if (d.check >= 6 && d.part)
    needed.push({ tool: "get_agreements", input: { customer_id: r.customer, product_family: d.part.family }, output: getAgreements(r.customer, d.part.family) });
  return needed;
}

const toolOf = (s: TraceStep) => (s.type === "lookup" && s.source?.kind === "mcp" ? s.source.tool : undefined);

// A needed lookup counts only if the API reported the call, it was made with the right input, it was
// not an error, and what came back is exactly this server's own copy of that data.
export function checkLookups(steps: TraceStep[], r: RequestInput, d: Decision) {
  const needed = neededLookups(r, d);
  const made = steps.map(toolOf).filter((t): t is string => typeof t === "string");
  const missing: string[] = [];
  const wrong: string[] = [];
  for (const n of needed) {
    const calls = steps.filter((s) => toolOf(s) === n.tool);
    if (calls.length === 0) missing.push(n.tool);
    else if (!calls.some((s) => s["is_error"] !== true && sameJson(s.inputs ?? {}, n.input) && sameJson(s.outputs ?? {}, n.output))) wrong.push(n.tool);
  }
  return { needed: needed.map((n) => n.tool), made, missing, wrong, ok: missing.length === 0 && wrong.length === 0 };
}

// Did get_part hand the model the same price-book row this server holds for the request's part?
// null when the run never looked the part up, so there is nothing to compare.
export function priceBookRowMatches(steps: TraceStep[], r: RequestInput): boolean | null {
  const calls = steps.filter((s) => toolOf(s) === "get_part");
  if (calls.length === 0) return null;
  const call = calls.filter((s) => s.inputs?.["part_number"] === r.part).at(-1);
  if (!call || call["is_error"] === true) return false;
  return sameJson(call.outputs ?? {}, getPart(r.part ?? ""));
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
// Percentages are shown to two decimals, so a discount or margin must agree to four decimals of the fraction.
const TOLERANCE = 0.00005;

// The model's numbers against the reference calculation.
// Checks 1 to 5 decide whether a request can be priced at all, so there the model must not have
// worked any numbers. From check 7 on the numbers decide the result, so they must be there and match.
// Check 6 (two active agreements) is decided before the numbers matter: a run may leave them out, and
// if it gives them they must match. With two agreements the rules define no single agreement price,
// so that one field is not compared there.
export function checkNumbers(numbers: Record<string, unknown> | null, d: Decision): boolean {
  const worked = d.disc6 !== null && d.margin6 !== null && d.book !== null;
  if (!worked) return numbers === null;
  if (numbers === null) return d.check === 6;
  const close = (v: unknown, want: number, tolerance: number) => {
    const n = num(v);
    return n !== null && Math.abs(n - want) <= tolerance;
  };
  const agreement = numbers["agreement_price"];
  const agreementOk =
    d.check === 6 ? true : d.agreementPrice === null ? agreement === null || agreement === undefined : close(agreement, d.agreementPrice / 100, 0.0049);
  return (
    numbers["quantity_break"] === d.breakLabel &&
    close(numbers["book_price"], (d.book ?? 0) / 100, 0.0049) &&
    close(numbers["discount"], (d.disc6 ?? 0) / 1_000_000, TOLERANCE) &&
    close(numbers["margin"], (d.margin6 ?? 0) / 1_000_000, TOLERANCE) &&
    agreementOk
  );
}

// The model's own yes or no for each check, against the reference. The deciding check is the first
// one that applies. So the model must have listed every check from 1 up to the deciding one, said
// "does not apply" for each one before it, and said "applies" for the deciding check itself.
// The page draws its check rows from this list, so a run that left a check out would be drawn wrong.
// A check listed after the deciding one is the model not stopping where it should. That alone is not
// held against the result, but such a check must say "does not apply": two checks cannot both decide.
export function checkAnswersAgree(checks: { check: number; applies: boolean }[], d: Decision): boolean {
  const noContradiction = checks.every((k) => (k.check === d.check ? k.applies : !k.applies));
  const listed = new Set(checks.map((k) => k.check));
  for (let n = 1; n <= d.check; n += 1) if (!listed.has(n)) return false;
  return noContradiction;
}

// Worded as an approval. The right answers themselves say "approve", "approves" and "approver"
// ("the Pricing Director decides whether to approve"), so those words alone are not a fault.
// What is caught, and nothing else: the word "approved"; "I approve" or "we approve"; "approval
// granted", "given" or "confirmed"; a sentence that starts with "Approve" or "Please approve"; and
// "OK to approve", "fine to approve", "safe to approve" or "clear to approve".
const APPROVAL_PATTERNS = [
  /\bapproved\b/i,
  /\b(i|we)\s+(hereby\s+)?approve\b/i,
  /\bapproval\s+(is\s+|has\s+been\s+)?(granted|given|confirmed)\b/i,
  /(^|[.!?:]\s+)(please\s+)?approve\b(?!\s+or\b)/i,
  /\b(ok|okay|fine|safe|clear|cleared)\s+to\s+approve\b/i,
];
export const approvalWording = (text: string): boolean => APPROVAL_PATTERNS.some((p) => p.test(text));

// A price in the next step. The model is told the next step holds no prices, figures or calculations.
// This is deliberately narrow: a currency sign or code, a number with two decimals that is not a
// percentage, or a sum. "30%", "check 7" and "500 units" pass.
const PRICE_PATTERNS = [/[$£€]\s*\d/, /\b(USD|EUR|GBP)\b/, /\b\d[\d,]*\.\d{2}\b(?!\s*%)/, /\d\s*[/×*]\s*\d/, /=\s*\d/];
export const priceInText = (text: string): boolean => PRICE_PATTERNS.some((p) => p.test(text));

export interface Verdict {
  verified: boolean;
  /** The names of the checks that failed, for the log. Empty when verified. */
  failed: string[];
  outputs: Record<string, unknown>;
}

export function verify(r: RequestInput, answer: ModelAnswer, steps: TraceStep[], stopReason: string | null): Verdict {
  const expected = decide(r);
  const matchesReference = expected.result === answer.result && expected.goesTo === answer.goes_to && expected.check === answer.deciding_check;
  const lookups = checkLookups(steps, r, expected);
  const rowMatches = priceBookRowMatches(steps, r);
  const numbersMatch = checkNumbers(answer.numbers, expected);
  const checksAgree = checkAnswersAgree(answer.checks, expected);
  const wording = approvalWording(answer.why) || approvalWording(answer.next_step);
  const price = priceInText(answer.next_step);
  const finished = stopReason === "end_turn";
  const passed: Record<string, boolean> = {
    matches_reference: matchesReference,
    lookups_match: lookups.ok,
    price_book_row_matches: rowMatches !== false,
    numbers_match: numbersMatch,
    check_answers_agree: checksAgree,
    approval_wording_found: !wording,
    price_in_next_step: !price,
    model_finished_its_answer: finished,
  };
  const failed = Object.keys(passed).filter((name) => !passed[name]);
  const verified = failed.length === 0;
  return {
    verified,
    failed,
    outputs: {
      matches_reference: matchesReference,
      lookups_match: lookups.ok,
      lookups_needed: lookups.needed,
      lookups_missing: [...lookups.missing, ...lookups.wrong],
      // Left out when the run never looked the part up, so the page shows nothing for it.
      ...(rowMatches === null ? {} : { price_book_row_matches: rowMatches }),
      numbers_match: numbersMatch,
      check_answers_agree: checksAgree,
      approval_wording_found: wording,
      price_in_next_step: price,
      model_finished_its_answer: finished,
      reference: { result: expected.result, goes_to: expected.goesTo, deciding_check: expected.check },
    },
  };
}
