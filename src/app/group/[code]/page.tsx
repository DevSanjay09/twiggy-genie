"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Copy, Plus, ShoppingBag, Users } from "lucide-react";

interface GroupItem {
  id: string;
  participant_name: string;
  dish_id: string;
  dish_name: string;
  quantity: number;
  unit_price_rupees: number;
  line_total_rupees: number;
}

interface GroupMenuDish {
  id: string;
  name: string;
  veg_type: string;
  spice_level: number;
  price_rupees: number;
}

interface GroupData {
  code: string;
  status: string;
  is_host: boolean;
  expires_at: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
  } | null;
  host_constraints: { diet: string; allergens: string[] };
  items: GroupItem[];
  total_rupees: number;
  menu: GroupMenuDish[];
}

export default function GroupOrderPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const code = params.code;
  const [group, setGroup] = useState<GroupData | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/group-orders/${code}`);
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message ?? "Group order not found.");
      return;
    }
    setGroup(data as GroupData);
  }, [code]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => clearInterval(id);
  }, [load]);

  async function addDish(dishId: string) {
    if (!name.trim()) {
      setError("Enter your name first so the host knows who added what.");
      return;
    }
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/group-orders/${code}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "add",
          participant_name: name.trim(),
          dish_id: dishId,
          quantity: 1,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? "Could not add item.");
        return;
      }
      setGroup(data as GroupData);
      setMessage("Item added to the group order.");
    } finally {
      setBusy(false);
    }
  }

  async function handleMerge() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/group-orders/${code}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "merge" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? "Could not merge into cart.");
        return;
      }
      router.push("/");
    } finally {
      setBusy(false);
    }
  }

  function copyLink() {
    if (typeof window !== "undefined") {
      void navigator.clipboard.writeText(window.location.href);
      setMessage("Share link copied.");
    }
  }

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-curry">
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            Group Order · {code}
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-ink">
            {group?.restaurant?.name ?? "Loading group order…"}
          </h1>
          {group && (
            <p className="text-xs text-ink/60">
              {group.restaurant?.city} · {group.restaurant?.cuisine} · Host rules: {group.host_constraints.diet}
              {group.host_constraints.allergens.length > 0
                ? `, no ${group.host_constraints.allergens.join(", ")}`
                : ""}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={copyLink}
            className="inline-flex items-center gap-1.5 rounded border border-ink/20 bg-white px-3 py-2 text-xs font-medium hover:bg-ink/5"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            Copy link
          </button>
          <Link
            href="/"
            className="rounded border border-ink/20 bg-white px-3 py-2 text-xs font-medium hover:bg-ink/5"
          >
            Back to Genie
          </Link>
        </div>
      </div>

      {error && (
        <p className="rounded border border-chilli/30 bg-chilli/8 px-3 py-2 text-xs font-medium text-chilli">
          {error}
        </p>
      )}
      {message && (
        <p className="rounded border border-curry/25 bg-curry/6 px-3 py-2 text-xs font-medium text-curry">
          {message}
        </p>
      )}

      {group && (
        <div className="grid gap-6 md:grid-cols-[1fr_320px]">
          <section className="space-y-3 rounded-md border border-ink/15 bg-white p-4 shadow-sm">
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-ink/85">Your name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Aarav"
                className="w-full rounded border border-ink/20 px-3 py-2 text-sm focus:border-curry focus:outline-none"
              />
            </label>

            <h2 className="pt-2 font-display text-base font-semibold text-ink">
              Safe menu ({group.menu.length})
            </h2>
            <ul className="divide-y divide-ink/10">
              {group.menu.map((dish) => (
                <li key={dish.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                  <div>
                    <p className="font-medium text-ink">{dish.name}</p>
                    <p className="text-xs text-ink/55 tabular-nums">
                      {dish.id} · {dish.veg_type} · spice {dish.spice_level} · ₹{dish.price_rupees}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || group.status !== "OPEN"}
                    onClick={() => void addDish(dish.id)}
                    className="inline-flex items-center gap-1 rounded bg-curry px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-curry/90 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <aside className="flex flex-col rounded-md border border-ink/15 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between border-b border-dashed border-ink/20 pb-2.5">
              <h2 className="font-display text-base font-semibold text-ink">Group docket</h2>
              <span className="rounded bg-steel px-2 py-0.5 text-[11px] font-semibold text-ink/75">
                {group.status}
              </span>
            </div>

            {group.items.length === 0 ? (
              <p className="py-6 text-center text-xs text-ink/55">
                No items yet. Share this link with friends!
              </p>
            ) : (
              <ul className="flex-1 divide-y divide-dashed divide-ink/12 py-2">
                {group.items.map((item) => (
                  <li key={item.id} className="flex items-start justify-between gap-2 py-2 text-xs">
                    <div>
                      <p className="font-medium text-ink">
                        {item.quantity} × {item.dish_name}
                      </p>
                      <p className="text-ink/55">Added by {item.participant_name}</p>
                    </div>
                    <span className="font-semibold tabular-nums">₹{item.line_total_rupees}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="border-t border-dashed border-ink/20 pt-3">
              <div className="flex items-center justify-between text-sm font-semibold text-ink">
                <span>Total</span>
                <span className="tabular-nums">₹{group.total_rupees}</span>
              </div>
              {group.is_host && group.status === "OPEN" && group.items.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleMerge()}
                  className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded bg-ink px-3 py-2 text-xs font-semibold text-steel hover:bg-ink/90 disabled:opacity-50"
                >
                  <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
                  Merge into my cart
                </button>
              )}
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
