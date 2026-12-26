import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser, requireSessionOrBearer } from "@/services/auth";
import {
  addGroupOrderItem,
  getGroupOrderByCode,
  mergeGroupOrderIntoHostCart,
} from "@/services/group-order";
import { errorResponse } from "@/lib/http";

const groupPostSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    participant_name: z.string().min(1).max(40),
    dish_id: z.string().min(1).max(40),
    quantity: z.number().int().min(1).max(20).default(1),
  }),
  z.object({
    action: z.literal("merge"),
  }),
]);

export async function GET(
  _req: Request,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const { code } = await context.params;
    const viewer = await getSessionUser().catch(() => null);
    const data = await getGroupOrderByCode(code, viewer?.id);
    return NextResponse.json(data);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const { code } = await context.params;
    const body = groupPostSchema.parse(await req.json());
    if (body.action === "merge") {
      const host = await requireSessionOrBearer(req);
      const result = await mergeGroupOrderIntoHostCart(host, code);
      return NextResponse.json(result);
    }
    const updated = await addGroupOrderItem(code, {
      participantName: body.participant_name,
      dishId: body.dish_id,
      quantity: body.quantity,
    });
    return NextResponse.json(updated);
  } catch (err) {
    return errorResponse(err);
  }
}
