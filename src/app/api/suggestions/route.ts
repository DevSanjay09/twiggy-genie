import { NextResponse } from "next/server";
import { desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { dishes, orderItems, orders, restaurants } from "@/db/schema";
import { paiseToRupees } from "@/core/money";
import { evaluate } from "@/core/policy";
import { sanitizeDisplayText } from "@/core/sanitize";
import {
  getTimeOfDaySuggestions,
  getWeatherSuggestion,
  type SuggestionChip,
} from "@/core/suggestions";
import { requireSessionOrBearer } from "@/services/auth";
import { isRestaurantAvailable } from "@/services/catalog";
import { errorResponse } from "@/lib/http";

async function fetchWeatherChip(lat: number, lng: number): Promise<SuggestionChip | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,weather_code`;
    const res = await fetch(url, { signal: controller.signal, next: { revalidate: 1800 } });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const temp = data.current?.temperature_2m;
    const code = data.current?.weather_code;
    if (typeof temp !== "number" || typeof code !== "number") return null;
    return getWeatherSuggestion({ temperatureC: temp, weatherCode: code });
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function GET(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const db = getDb();

    const timeData = getTimeOfDaySuggestions(new Date());
    const weatherPromise = fetchWeatherChip(user.lat, user.lng);

    const pastOrders = await db
      .select({ id: orders.id, restaurantId: orders.restaurantId })
      .from(orders)
      .where(eq(orders.userId, user.id))
      .orderBy(desc(orders.placedAt))
      .limit(20);

    let frequent: Array<{
      dish_id: string;
      dish_name: string;
      restaurant_id: string;
      restaurant_name: string;
      order_count: number;
      price_rupees: number;
    }> = [];

    if (pastOrders.length > 0) {
      const orderIds = pastOrders.map((o) => o.id);
      const restIds = Array.from(new Set(pastOrders.map((o) => o.restaurantId)));
      const [itemRows, restRows] = await Promise.all([
        db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds)),
        db.select().from(restaurants).where(inArray(restaurants.id, restIds)),
      ]);
      const restMap = new Map(restRows.map((r) => [r.id, r]));

      const counts = new Map<string, number>();
      for (const item of itemRows) {
        counts.set(item.dishId, (counts.get(item.dishId) ?? 0) + item.quantity);
      }

      const dishIds = Array.from(counts.keys());
      if (dishIds.length > 0) {
        const liveDishes = await db.select().from(dishes).where(inArray(dishes.id, dishIds));
        frequent = liveDishes
          .filter((d) => {
            const rest = restMap.get(d.restaurantId);
            if (!rest || !isRestaurantAvailable(rest)) return false;
            return evaluate(d, { diet: user.diet, allergens: user.allergens }).allowed;
          })
          .map((d) => ({
            dish_id: d.id,
            dish_name: sanitizeDisplayText(d.name, 80),
            restaurant_id: d.restaurantId,
            restaurant_name: sanitizeDisplayText(restMap.get(d.restaurantId)?.name ?? "", 60),
            order_count: counts.get(d.id) ?? 0,
            price_rupees: paiseToRupees(d.pricePaise),
          }))
          .sort((a, b) => b.order_count - a.order_count)
          .slice(0, 3);
      }
    }

    const weather = await weatherPromise;
    return NextResponse.json({
      period: timeData.period,
      suggestions: weather ? [weather, ...timeData.suggestions] : timeData.suggestions,
      frequently_ordered: frequent,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
