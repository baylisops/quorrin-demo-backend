// The MCP server: four read-only tools over made-up data. No tool writes anything.
import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { getAgreements, getCustomer, getPart, getRules } from "./lookups.js";

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });

export const mcpHandler = createMcpHandler(
  (server) => {
    server.registerTool(
      "get_rules",
      {
        description: "The margin floor, quantity breaks, discount limits and the nine checks in order. Read-only. Made-up data.",
        inputSchema: z.object({}),
      },
      async () => text(getRules()),
    );
    server.registerTool(
      "get_part",
      {
        description: "One price-book row by exact part number: cost, book price at each quantity break, effective date, export flag. A near match is not a match.",
        inputSchema: z.object({ part_number: z.string().max(40) }),
      },
      async ({ part_number }) => text(getPart(part_number)),
    );
    server.registerTool(
      "get_customer",
      {
        description: "One customer by exact customer ID.",
        inputSchema: z.object({ customer_id: z.string().max(20) }),
      },
      async ({ customer_id }) => text(getCustomer(customer_id)),
    );
    server.registerTool(
      "get_agreements",
      {
        description: "Every agreement for a customer ID and product family, with which are active today and which have expired.",
        inputSchema: z.object({ customer_id: z.string().max(20), product_family: z.string().max(60) }),
      },
      async ({ customer_id, product_family }) => text(getAgreements(customer_id, product_family)),
    );
  },
  { serverInfo: { name: "quorrin-reference", version: "0.1.0" } },
);
