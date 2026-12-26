import { NextResponse } from "next/server";
import { requireSessionOrBearer } from "@/services/auth";
import { trackOrder } from "@/services/order";
import { errorResponse } from "@/lib/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireSessionOrBearer(req);
    const { id } = await context.params;
    const order = await trackOrder(user, id);
    return NextResponse.json(order);
  } catch (err) {
    return errorResponse(err);
  }
}
