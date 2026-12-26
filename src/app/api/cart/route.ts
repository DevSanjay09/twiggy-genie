import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionOrBearer } from "@/services/auth";
import { addToCart, clearCart, viewCart } from "@/services/cart";
import { errorResponse } from "@/lib/http";

const cartMutationSchema = z.object({
  dish_id: z.string().min(1).max(40),
  quantity: z.number().int().min(0).max(50),
  mode: z.enum(["add", "set"]).default("add"),
  replace_dish_id: z.string().min(1).max(40).optional(),
  replace_cart: z.boolean().optional(),
  max_total: z.number().positive().max(100_000).optional(),
  exclude_allergens: z.array(z.string().max(40)).max(20).optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const cart = await viewCart(user);
    return NextResponse.json(cart);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const body = cartMutationSchema.parse(await req.json());
    const cart = await addToCart(user, {
      dishId: body.dish_id,
      quantity: body.quantity,
      mode: body.mode,
      replaceDishId: body.replace_dish_id,
      replaceCart: body.replace_cart,
      maxTotal: body.max_total,
      excludeAllergens: body.exclude_allergens,
    });
    return NextResponse.json(cart);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const cart = await clearCart(user);
    return NextResponse.json(cart);
  } catch (err) {
    return errorResponse(err);
  }
}
