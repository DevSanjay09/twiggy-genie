import { describe, expect, it } from "vitest";
import { MCP_TOOL_NAMES } from "@/mcp/schemas";

describe("MCP tool contract", () => {
  it("keeps the exact eight required MCP tool names", () => {
    expect([...MCP_TOOL_NAMES]).toEqual([
      "search_restaurants",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
    ]);
  });
});
