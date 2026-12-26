import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionOrBearer } from "@/services/auth";
import { createGroupOrder } from "@/services/group-order";
import { errorResponse } from "@/lib/http";

const createGroupSchema = z.object({
  restaurant_id: z.string().min(1).max(40),
});

export async function POST(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const body = createGroupSchema.parse(await req.json());
    const group = await createGroupOrder(user, body.restaurant_id);
    return NextResponse.json(group, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
