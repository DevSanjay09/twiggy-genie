import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb } from "./index";
import { dishes, restaurants } from "./schema";
import { sanitizeDescription } from "@/core/sanitize";
import { rupeesToPaise } from "@/core/money";
import { VEG_TYPES } from "@/core/types";

const restaurantInputSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const dishInputSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number(),
});

async function main() {
  const dataDir = path.resolve(process.cwd(), "data");
  const rawRestaurants = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8"),
  ) as unknown;
  const rawDishes = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8"),
  ) as unknown;

  const parsedRestaurants = z.array(restaurantInputSchema).parse(rawRestaurants);
  const parsedDishes = z.array(dishInputSchema).parse(rawDishes);

  const db = getDb();

  let flaggedCount = 0;
  let closedCount = 0;
  let lateNightCount = 0;

  const restaurantRows = parsedRestaurants.map((r) => {
    const fallback = `${r.cuisine} favourites in ${r.city}, cooked fresh.`;
    const safe = sanitizeDescription(r.description, fallback);
    if (safe.flagged) flaggedCount += 1;
    if (!r.is_open) closedCount += 1;
    if (r.open_hours === "18:00-02:00") lateNightCount += 1;
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
      descriptionRaw: r.description,
      descriptionSafe: safe.descriptionSafe,
      flagged: safe.flagged,
    };
  });

  await db
    .insert(restaurants)
    .values(restaurantRows)
    .onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: sql`excluded.name`,
        city: sql`excluded.city`,
        cuisine: sql`excluded.cuisine`,
        lat: sql`excluded.lat`,
        lng: sql`excluded.lng`,
        rating: sql`excluded.rating`,
        openHours: sql`excluded.open_hours`,
        isOpen: sql`excluded.is_open`,
        priceBand: sql`excluded.price_band`,
        descriptionRaw: sql`excluded.description_raw`,
        descriptionSafe: sql`excluded.description_safe`,
        flagged: sql`excluded.flagged`,
      },
    });

  const batchSize = 250;
  for (let i = 0; i < parsedDishes.length; i += batchSize) {
    const chunk = parsedDishes.slice(i, i + batchSize).map((d) => ({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      pricePaise: rupeesToPaise(d.price),
      allergens: d.allergens,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    }));

    await db
      .insert(dishes)
      .values(chunk)
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`,
          spiceLevel: sql`excluded.spice_level`,
          pricePaise: sql`excluded.price_paise`,
          allergens: sql`excluded.allergens`,
          prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
  }

  console.log(
    `Seeded ${restaurantRows.length} restaurants (${closedCount} closed, ${flaggedCount} flagged, ${lateNightCount} late-night) and ${parsedDishes.length} dishes.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
