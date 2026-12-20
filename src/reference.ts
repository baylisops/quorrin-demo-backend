// Made-up reference data for Quorrin Interconnect, a fictional company. Money is in cents.
// Mirrors the skill's reference files (price-book.csv, customers.csv, agreements.csv, rules.md).

export interface Part {
  pn: string;
  desc: string;
  family: string;
  cost: number;
  b1: number;
  b2: number;
  b3: number;
  eff: string;
  exportControlled: boolean;
}
export interface Customer {
  id: string;
  name: string;
  type: string;
}
export interface Agreement {
  id: string;
  customer: string;
  family: string;
  discountPct: number;
  start: string;
  end: string;
}

export const TODAY = "2026-12-17";
export const STALE_BEFORE = "2025-12-17";
export const FLOOR_PCT = 30;
export const LIMITS: { upToPct: number; role: string }[] = [
  { upToPct: 10, role: "Pricing Analyst" },
  { upToPct: 20, role: "Pricing Manager" },
  { upToPct: 30, role: "Pricing Director" },
];
export const TOP_ROLE = "Vice President";

type PartRow = [string, string, string, number, number, number, number, string, boolean];
// prettier-ignore
const P: PartRow[] = [
  ["QUOR-CIRC-1001", "Circular connector, 3-way, size 8, plug", "Circular connectors", 980, 2150, 2064, 1978, "2026-01-01", false],
  ["QUOR-CIRC-1002", "Circular connector, 3-way, size 8, receptacle", "Circular connectors", 1040, 2275, 2184, 2093, "2026-01-01", false],
  ["QUOR-CIRC-1003", "Circular connector, 6-way, size 10, plug", "Circular connectors", 1490, 3100, 2976, 2852, "2026-01-01", false],
  ["QUOR-CIRC-1004", "Circular connector, 6-way, size 10, receptacle", "Circular connectors", 1560, 3250, 3120, 2990, "2026-01-01", false],
  ["QUOR-CIRC-1005", "Circular connector, 19-way, size 14, plug", "Circular connectors", 3820, 6400, 6144, 5888, "2026-07-01", false],
  ["QUOR-CIRC-1006", "Circular connector, 19-way, size 14, receptacle", "Circular connectors", 3950, 6600, 6336, 6072, "2026-07-01", false],
  ["QUOR-CIRC-1007", "Circular connector, 37-way, size 20, plug", "Circular connectors", 7100, 12800, 12288, 11776, "2026-07-01", false],
  ["QUOR-CIRC-1008", "Circular connector, 55-way, size 22, sealed receptacle", "Circular connectors", 14200, 23600, 22656, 21712, "2026-07-01", true],
  ["QUOR-RECT-2001", "Rectangular connector, 9-way, plug", "Rectangular connectors", 610, 1380, 1325, 1270, "2026-01-01", false],
  ["QUOR-RECT-2002", "Rectangular connector, 15-way, plug", "Rectangular connectors", 790, 1720, 1651, 1582, "2026-01-01", false],
  ["QUOR-RECT-2003", "Rectangular connector, 25-way, receptacle", "Rectangular connectors", 1130, 2240, 2150, 2061, "2026-01-01", false],
  ["QUOR-RECT-2004", "Rectangular connector, 37-way, receptacle", "Rectangular connectors", 1680, 2990, 2870, 2751, "2026-07-01", false],
  ["QUOR-RECT-2005", "Rectangular connector, 50-way, filtered", "Rectangular connectors", 5800, 9200, 8832, 8464, "2026-07-01", false],
  ["QUOR-RECT-2006", "Rectangular connector, modular, 4-bay", "Rectangular connectors", 8450, 14900, 14304, 13708, "2025-03-01", false],
  ["QUOR-CONT-3001", "Contact, pin, size 20, crimp", "Contacts", 42, 115, 110, 106, "2026-01-01", false],
  ["QUOR-CONT-3002", "Contact, socket, size 20, crimp", "Contacts", 48, 125, 120, 115, "2026-01-01", false],
  ["QUOR-CONT-3003", "Contact, pin, size 16, crimp", "Contacts", 61, 148, 142, 136, "2026-01-01", false],
  ["QUOR-CONT-3004", "Contact, socket, size 16, crimp", "Contacts", 69, 162, 156, 149, "2026-01-01", false],
  ["QUOR-CONT-3005", "Contact, pin, size 12, power", "Contacts", 138, 260, 250, 239, "2026-07-01", false],
  ["QUOR-CONT-3006", "Contact, coaxial, size 8", "Contacts", 690, 1140, 1094, 1049, "2026-07-01", false],
  ["QUOR-BKSH-4001", "Backshell, straight, size 10", "Backshells", 520, 960, 922, 883, "2026-01-01", false],
  ["QUOR-BKSH-4002", "Backshell, straight, size 14", "Backshells", 670, 1210, 1162, 1113, "2026-01-01", false],
  ["QUOR-BKSH-4003", "Backshell, 90-degree, size 14", "Backshells", 940, 1580, 1517, 1454, "2026-01-01", false],
  ["QUOR-BKSH-4004", "Backshell, 90-degree, size 20", "Backshells", 1260, 2040, 1958, 1877, "2026-07-01", false],
  ["QUOR-BKSH-4005", "Backshell, shielded, size 22", "Backshells", 2100, 3750, 3600, 3450, "2025-06-01", false],
  ["QUOR-HARN-5001", "Wiring harness, 0.5 m, 6-way", "Wiring harnesses", 2240, 4100, 3936, 3772, "2026-01-01", false],
  ["QUOR-HARN-5002", "Wiring harness, 1 m, 6-way", "Wiring harnesses", 2710, 4950, 4752, 4554, "2026-01-01", false],
  ["QUOR-HARN-5003", "Wiring harness, 2 m, 19-way", "Wiring harnesses", 7400, 12100, 11616, 11132, "2026-07-01", false],
  ["QUOR-HARN-5004", "Wiring harness, 3 m, 19-way, shielded", "Wiring harnesses", 10300, 17200, 16512, 15824, "2026-07-01", false],
  ["QUOR-HARN-5005", "Wiring harness, 5 m, 37-way, shielded", "Wiring harnesses", 18800, 31000, 29760, 28520, "2026-07-01", true],
];
export const PARTS: Part[] = P.map(
  ([pn, desc, family, cost, b1, b2, b3, eff, exportControlled]) => ({
    pn,
    desc,
    family,
    cost,
    b1,
    b2,
    b3,
    eff,
    exportControlled,
  }),
);

export const CUSTOMERS: Customer[] = [
  { id: "C-01", name: "Tarrowby Motorsport", type: "Motorsport team" },
  { id: "C-02", name: "Halverbeck Endurance", type: "Motorsport team" },
  { id: "C-03", name: "Morrowick Aerospace", type: "Aerospace" },
  { id: "C-04", name: "Dunsraye Defense", type: "Defense" },
  { id: "C-05", name: "Fennimoor Race Supply", type: "Distributor" },
];

export const AGREEMENTS: Agreement[] = [
  {
    id: "AG-001",
    customer: "C-01",
    family: "Circular connectors",
    discountPct: 12,
    start: "2026-01-01",
    end: "2027-12-31",
  },
  {
    id: "AG-002",
    customer: "C-01",
    family: "Contacts",
    discountPct: 8,
    start: "2026-01-01",
    end: "2027-12-31",
  },
  {
    id: "AG-003",
    customer: "C-02",
    family: "Rectangular connectors",
    discountPct: 10,
    start: "2025-07-01",
    end: "2027-06-30",
  },
  {
    id: "AG-004",
    customer: "C-02",
    family: "Backshells",
    discountPct: 6,
    start: "2026-01-01",
    end: "2026-12-31",
  },
  {
    id: "AG-005",
    customer: "C-03",
    family: "Wiring harnesses",
    discountPct: 15,
    start: "2024-10-01",
    end: "2026-09-30",
  },
  {
    id: "AG-006",
    customer: "C-03",
    family: "Circular connectors",
    discountPct: 9,
    start: "2026-04-01",
    end: "2028-03-31",
  },
  {
    id: "AG-007",
    customer: "C-04",
    family: "Contacts",
    discountPct: 14,
    start: "2026-01-01",
    end: "2027-12-31",
  },
  {
    id: "AG-008",
    customer: "C-04",
    family: "Contacts",
    discountPct: 10,
    start: "2026-06-01",
    end: "2027-05-31",
  },
  {
    id: "AG-009",
    customer: "C-05",
    family: "Rectangular connectors",
    discountPct: 12,
    start: "2026-01-01",
    end: "2026-12-31",
  },
  {
    id: "AG-010",
    customer: "C-05",
    family: "Circular connectors",
    discountPct: 10,
    start: "2026-01-01",
    end: "2026-12-31",
  },
];

export const CHECK_TEXT: Record<number, string> = {
  1: "Part is export-controlled",
  2: "Part number is not in the price book",
  3: "Customer is not in the customer list",
  4: "Quantity or requested unit price is missing",
  5: "Book price effective date is older than the stale limit",
  6: "More than one active agreement covers the customer and product family",
  7: "Margin at the requested unit price is below the margin floor",
  8: "Requested unit price is at or above the active agreement price",
  9: "None of the above",
};

export const CHECK_SHORT: Record<number, string> = {
  1: "Export-controlled part",
  2: "Part not in the price book",
  3: "Customer not in the list",
  4: "Quantity or price missing",
  5: "Stale book price",
  6: "Conflicting agreements",
  7: "Below margin floor",
  8: "At or above agreement price",
  9: "Discount limit",
};
