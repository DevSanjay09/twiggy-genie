import { NextResponse } from "next/server";
import { requireSessionOrBearer } from "@/services/auth";
import { cancelOrder } from "@/services/order";
import { errorResponse } from "@/lib/http";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireSessionOrBearer(req);
    const { id } = await context.params;
    const result = await cancelOrder(user, id);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
