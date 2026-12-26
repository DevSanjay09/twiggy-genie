import { z } from "zod";
import { CUISINES } from "@/core/types";

export const MCP_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export const searchRestaurantsInput = z.object({
  query: z.string().max(120).optional().describe("Dish, cuisine, or restaurant keyword"),
  cuisine: z
    .enum(CUISINES)
    .optional()
    .describe("Exact cuisine category (case-insensitive on HTTP API)"),
  veg_only: z.boolean().optional().describe("Restrict results to vegetarian dishes"),
  min_price: z.number().min(0).optional().describe("Minimum dish price in rupees"),
  max_price: z.number().min(0).optional().describe("Maximum dish price in rupees"),
  min_rating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating"),
  max_eta_minutes: z
    .number()
    .int()
    .positive()
    .max(240)
    .optional()
    .describe("Maximum estimated delivery time in minutes"),
  spice_level: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe("Minimum spice level from 0 (mild/sweet) to 5 (very spicy)"),
  max_spice_level: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe("Maximum spice level from 0 to 5"),
  exclude_allergens: z
    .array(z.string().max(40))
    .max(20)
    .optional()
    .describe("Additional allergens to exclude on top of the user profile"),
  limit: z.number().int().min(1).max(25).optional().describe("Max restaurants to return"),
});

export const getMenuInput = z.object({
  restaurant_id: z.string().min(1).max(40).describe("Restaurant ID, e.g. R001"),
  veg_only: z.boolean().optional(),
  max_price: z.number().min(0).optional(),
  spice_level: z.number().int().min(0).max(5).optional(),
  max_spice_level: z.number().int().min(0).max(5).optional(),
  exclude_allergens: z.array(z.string().max(40)).max(20).optional(),
});

export const addToCartInput = z.object({
  dish_id: z.string().min(1).max(40).describe("Dish ID, e.g. D0001"),
  quantity: z.number().int().min(0).max(50).describe("Quantity (use 0 with mode='set' to remove)"),
  mode: z.enum(["add", "set"]).default("add"),
  replace_dish_id: z.string().min(1).max(40).optional().describe("Swap this dish out atomically"),
  replace_cart: z
    .boolean()
    .optional()
    .describe("Set true to clear the cart when switching restaurants"),
  max_total: z.number().positive().max(100_000).optional().describe("Hard cart total cap in rupees"),
  exclude_allergens: z
    .array(z.string().max(40))
    .max(20)
    .optional()
    .describe("Additional allergens to tighten onto the cart"),
});

export const viewCartInput = z.object({});

export const previewOrderInput = z.object({
  max_total: z
    .number()
    .positive()
    .max(100_000)
    .optional()
    .describe("Hard total cap in rupees; fails preview if exceeded"),
});

export const placeOrderInput = z.object({
  confirmation_id: z
    .string()
    .min(10)
    .max(128)
    .describe("Single-use confirmation ID returned by preview_order"),
  acknowledge: z
    .array(z.string().max(40))
    .max(10)
    .optional()
    .describe("Required flags such as HIGH_VALUE or OVER_BUDGET after explicit user re-confirmation"),
});

export const trackOrderInput = z.object({
  order_id: z.string().min(1).max(80).optional().describe("Order ID; defaults to the latest order"),
});

export const cancelOrderInput = z.object({
  order_id: z.string().min(1).max(80).describe("Order ID to cancel (only PLACED or ACCEPTED)"),
});

export const toolErrorOutput = z.object({
  code: z.string(),
  message: z.string(),
  next_step: z.string(),
});

const safeDishOutput = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  price_rupees: z.number(),
  allergens: z.array(z.string()),
  prep_minutes: z.number(),
  rating: z.number(),
});

export const searchRestaurantsOutput = z.object({
  city: z.string(),
  active_constraints: z.record(z.string(), z.unknown()),
  restaurants: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      rating: z.number(),
      open_hours: z.string(),
      price_band: z.number(),
      eta_minutes: z.number(),
      description: z.string(),
      matching_dish_count: z.number(),
      sample_dishes: z.array(safeDishOutput),
    }),
  ),
  total_matching_restaurants: z.number(),
});

export const getMenuOutput = z.object({
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    rating: z.number(),
    open_hours: z.string(),
    price_band: z.number(),
    eta_minutes: z.number(),
    description: z.string(),
  }),
  dishes: z.array(safeDishOutput),
  hidden_by_reason: z.record(z.string(), z.number()),
  active_constraints: z.object({
    diet: z.string(),
    allergens: z.array(z.string()),
  }),
});

export const cartOutput = z.object({
  cart_id: z.string(),
  version: z.number(),
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      unit_price_rupees: z.number(),
      unit_price_paise: z.number(),
      line_total_rupees: z.number(),
      prep_minutes: z.number(),
      veg_type: z.string(),
      spice_level: z.number(),
    }),
  ),
  total_rupees: z.number(),
  total_paise: z.number(),
  eta_minutes: z.number(),
  active_constraints: z.record(z.string(), z.unknown()),
  warnings: z.array(z.string()),
});

export const previewOrderOutput = z.object({
  confirmation_id: z.string(),
  expires_at: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      unit_price_rupees: z.number(),
      line_total_rupees: z.number(),
    }),
  ),
  total_rupees: z.number(),
  total_paise: z.number(),
  eta_minutes: z.number(),
  required_acks: z.array(z.string()),
});

export const placeOrderOutput = z.object({
  order_id: z.string(),
  status: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  total_rupees: z.number(),
  eta_minutes: z.number(),
  placed_at: z.string(),
});

export const trackOrderOutput = z.object({
  order_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  status: z.string(),
  can_cancel: z.boolean(),
  minutes_left: z.number(),
  total_rupees: z.number(),
  placed_at: z.string(),
  cancelled_at: z.string().nullable(),
  timeline: z.array(
    z.object({
      status: z.string(),
      at: z.string(),
      reached: z.boolean(),
    }),
  ),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      unit_price_rupees: z.number(),
    }),
  ),
});

export const cancelOrderOutput = z.object({
  order_id: z.string(),
  status: z.string(),
  message: z.string(),
});
