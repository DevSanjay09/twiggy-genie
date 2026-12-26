import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionOrBearer } from "@/services/auth";
import { listOrders, placeOrder, previewOrder } from "@/services/order";
import { errorResponse } from "@/lib/http";

const orderPostSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("preview"),
    max_total: z.number().positive().max(100_000).optional(),
  }),
  z.object({
    action: z.literal("place"),
    confirmation_id: z.string().min(10).max(128),
    acknowledge: z.array(z.string().max(40)).max(10).default([]),
  }),
]);

export async function GET(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const orders = await listOrders(user);
    return NextResponse.json({ orders });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const body = orderPostSchema.parse(await req.json());
    if (body.action === "preview") {
      const preview = await previewOrder(user, body.max_total);
      return NextResponse.json(preview);
    }
    const order = await placeOrder(user, body.confirmation_id, body.acknowledge);
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
