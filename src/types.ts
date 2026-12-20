// Shapes shared by the pricing demo. The trace shape follows the skill's reference/trace-format.md.

export type StepType = "read_request" | "lookup" | "check" | "calculation" | "verify";
export type Outcome = "Recommend" | "Flag" | "Route";

export interface TraceSource {
  kind: string;
  name?: string;
  server?: string;
  tool?: string;
}

export interface TraceStep {
  n: number;
  type: StepType;
  caption: string;
  source?: TraceSource | null;
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
  check?: number;
  rule?: string;
  applies?: boolean;
  evidence?: string;
  [extra: string]: unknown;
}

export interface Trace {
  trace_version: string;
  run: {
    run_id: string;
    skill: string;
    skill_version: string;
    run_number: number | null;
    surface: string;
    model: string | null;
    started_at: string | null;
    ended_at: string | null;
    duration_s: number | null;
    data_note: string;
    [extra: string]: unknown;
  };
  request: {
    request_id: string;
    request_date: string;
    customer_id: string;
    part_number: string | null;
    quantity: number | null;
    requested_unit_price: number | null;
    note: string | null;
  };
  steps: TraceStep[];
  outcome: {
    result: Outcome;
    goes_to: string;
    deciding_check: number;
    rule: string;
    why: string;
    next_step: string;
    [extra: string]: unknown;
  };
  approval: {
    kind: string;
    approver_role: string;
    status: string;
    decided_by: string | null;
    decided_at: string | null;
  };
}

// kind "sample": built from the reference calculation, never shown as a real run.
// kind "real": a recorded run, with the date it was recorded.
// kind "live": returned by the live backend during this visit.
export interface TraceEntry {
  id: string;
  kind: "sample" | "real" | "live";
  recordedOn: string | null;
  title: string;
  sub: string;
  trace: Trace;
}
