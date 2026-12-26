import { McpServer } from "@modelcontextprotocol/server";
import type { AuthenticatedUser } from "@/services/auth";
import { getMenu, searchRestaurants } from "@/services/catalog";
import { addToCart, viewCart } from "@/services/cart";
import { cancelOrder, previewOrder, trackOrder } from "@/services/order";
import { isServiceError } from "@/services/errors";
import {
  addToCartInput,
  cancelOrderInput,
  cancelOrderOutput,
  cartOutput,
  getMenuInput,
  getMenuOutput,
  placeOrderInput,
  placeOrderOutput,
  previewOrderInput,
  previewOrderOutput,
  searchRestaurantsInput,
  searchRestaurantsOutput,
  trackOrderInput,
  trackOrderOutput,
  viewCartInput,
} from "./schemas";
import { placeOrder } from "@/services/order";

function okResult(summary: string, data: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: summary }],
    structuredContent: data,
  };
}

function errResult(err: unknown) {
  const payload = isServiceError(err)
    ? err.toToolPayload()
    : {
        code: "INTERNAL_ERROR",
        message: err instanceof Error ? err.message : "Unexpected error",
        next_step: "Retry or inspect server logs.",
      };
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: `${payload.code}: ${payload.message}` }],
    structuredContent: payload,
  };
}

/**
 * Registers the exact eight MCP tools for a single authenticated user.
 * All safety checks live in src/core/policy.ts and the services below.
 */
export function createTwiggyMcpServer(user: AuthenticatedUser): McpServer {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      title: "Search restaurants",
      description:
        "Search open restaurants in the user's city with ETA and up to 3 safe matching dishes. Diet and allergens are enforced server-side. spice_level is a minimum (0 to 5).",
      inputSchema: searchRestaurantsInput.shape,
      outputSchema: searchRestaurantsOutput.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        const res = await searchRestaurants(user, {
          query: args.query,
          cuisine: args.cuisine,
          vegOnly: args.veg_only,
          minPrice: args.min_price,
          maxPrice: args.max_price,
          minRating: args.min_rating,
          maxEtaMinutes: args.max_eta_minutes,
          spiceLevel: args.spice_level,
          maxSpiceLevel: args.max_spice_level,
          excludeAllergens: args.exclude_allergens,
          limit: args.limit,
        });
        return okResult(
          `Found ${res.total_matching_restaurants} open restaurants in ${res.city} matching your safety constraints.`,
          res as unknown as Record<string, unknown>,
        );
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get menu",
      description:
        "Return safe dishes for a restaurant along with counts of dishes hidden by diet or allergen rules.",
      inputSchema: getMenuInput.shape,
      outputSchema: getMenuOutput.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        const res = await getMenu(user, args.restaurant_id, {
          vegOnly: args.veg_only,
          maxPrice: args.max_price,
          spiceLevel: args.spice_level,
          maxSpiceLevel: args.max_spice_level,
          excludeAllergens: args.exclude_allergens,
        });
        return okResult(
          `${res.restaurant.name}: ${res.dishes.length} safe dishes (ETA ${res.restaurant.eta_minutes} min).`,
          res as unknown as Record<string, unknown>,
        );
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add or edit cart",
      description:
        "Add, set (0 removes), or swap (replace_dish_id) a dish in the cart. One restaurant per cart; pass replace_cart: true to switch. Constraints only tighten.",
      inputSchema: addToCartInput.shape,
      outputSchema: cartOutput.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        const cart = await addToCart(user, {
          dishId: args.dish_id,
          quantity: args.quantity,
          mode: args.mode,
          replaceDishId: args.replace_dish_id,
          replaceCart: args.replace_cart,
          maxTotal: args.max_total,
          excludeAllergens: args.exclude_allergens,
        });
        return okResult(
          `Cart updated: ${cart.items.length} item(s), total ₹${cart.total_rupees}, ETA ${cart.eta_minutes} min.`,
          cart as unknown as Record<string, unknown>,
        );
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "view_cart",
    {
      title: "View cart",
      description: "Inspect the current cart, total in rupees, ETA, active constraints, and warnings.",
      inputSchema: viewCartInput.shape,
      outputSchema: cartOutput.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async () => {
      try {
        const cart = await viewCart(user);
        return okResult(
          cart.items.length === 0
            ? "Your cart is empty."
            : `${cart.restaurant_name}: ${cart.items.length} item(s), total ₹${cart.total_rupees}, ETA ${cart.eta_minutes} min.`,
          cart as unknown as Record<string, unknown>,
        );
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview order",
      description:
        "Create a single-use confirmation ID valid for 5 minutes bound to the current cart version. Always show the full preview to the user and wait for explicit confirmation before calling place_order.",
      inputSchema: previewOrderInput.shape,
      outputSchema: previewOrderOutput.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        const preview = await previewOrder(user, args.max_total);
        return okResult(
          `Preview ready for ${preview.restaurant_name}: ₹${preview.total_rupees}, ETA ${preview.eta_minutes} min. Required acks: ${preview.required_acks.length > 0 ? preview.required_acks.join(", ") : "none"}.`,
          preview as unknown as Record<string, unknown>,
        );
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "place_order",
    {
      title: "Place order",
      description:
        "DESTRUCTIVE: Place a real order using a single-use confirmation_id from preview_order. Only call after showing the preview and receiving explicit user approval. Orders over ₹2,000 or over profile budget require a second explicit approval passing acknowledge flags.",
      inputSchema: placeOrderInput.shape,
      outputSchema: placeOrderOutput.shape,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const order = await placeOrder(user, args.confirmation_id, args.acknowledge ?? []);
        return okResult(
          `Order ${order.order_id} placed at ${order.restaurant_name} for ₹${order.total_rupees} (ETA ${order.eta_minutes} min).`,
          order as unknown as Record<string, unknown>,
        );
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "track_order",
    {
      title: "Track order",
      description: "Get the derived live status, timeline, and minutes left for an order (defaults to the latest).",
      inputSchema: trackOrderInput.shape,
      outputSchema: trackOrderOutput.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        const res = await trackOrder(user, args.order_id);
        return okResult(
          `Order ${res.order_id} is ${res.status} (${res.minutes_left} min left).`,
          res as unknown as Record<string, unknown>,
        );
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel order",
      description: "Cancel an order if it is still in PLACED or ACCEPTED status.",
      inputSchema: cancelOrderInput.shape,
      outputSchema: cancelOrderOutput.shape,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const res = await cancelOrder(user, args.order_id);
        return okResult(res.message, res as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    },
  );

  return server;
}
