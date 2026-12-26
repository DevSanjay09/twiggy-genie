import { NextResponse } from "next/server";
import { requireSessionOrBearer } from "@/services/auth";
import { getUsualFromRestaurant } from "@/services/preference";
import { errorResponse } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const url = new URL(req.url);
    const restaurant = url.searchParams.get("restaurant") ?? undefined;
    const usual = await getUsualFromRestaurant(user, restaurant);
    if (!usual) {
      return NextResponse.json({ usual: null, message: "No matching past order found." });
    }
    return NextResponse.json({ usual });
  } catch (err) {
    return errorResponse(err);
  }
}
