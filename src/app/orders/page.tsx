"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Clock, XCircle } from "lucide-react";
import { NavBar } from "@/components/NavBar";
import { readClientCache, writeClientCache } from "@/lib/client-cache";

interface OrderSummary {
  order_id: string;
  restaurant_id: string;
  status: string;
  can_cancel: boolean;
  minutes_left: number;
  total_rupees: number;
  placed_at: string;
}

export default function OrdersPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  async function loadOrders() {
    const oRes = await fetch("/api/orders");
    if (oRes.status === 401) {
      router.push("/login");
      return;
    }
    const oData = await oRes.json();
    const list = (oData.orders ?? []).slice(0, 10) as OrderSummary[];
    setOrders(list);
    writeClientCache("orders", list);
  }

  useEffect(() => {
    let active = true;
    const cachedOrders = readClientCache<OrderSummary[]>("orders");
    const cachedProfile = readClientCache<{ email?: string }>("profile");
    if (cachedProfile?.email) setEmail(cachedProfile.email);
    if (cachedOrders) {
      setOrders(cachedOrders.slice(0, 10));
      setLoading(false);
    }

    async function init() {
      try {
        const [pRes, oRes] = await Promise.all([fetch("/api/profile"), fetch("/api/orders")]);
        if (pRes.status === 401 || oRes.status === 401) {
          router.push("/login");
          return;
        }
        const [pData, oData] = await Promise.all([pRes.json(), oRes.json()]);
        if (!active) return;
        const list = (oData.orders ?? []).slice(0, 10) as OrderSummary[];
        setEmail(pData.email ?? "");
        setOrders(list);
        writeClientCache("profile", pData);
        writeClientCache("orders", list);
      } finally {
        if (active) setLoading(false);
      }
    }
    void init();
    const id = setInterval(() => void loadOrders(), 8000);
    return () => {
      active = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCancel(orderId: string) {
    setMessage(null);
    const res = await fetch(`/api/orders/${orderId}/cancel`, { method: "POST" });
    const data = await res.json();
    setMessage(res.ok ? `Order cancelled.` : data?.error?.message ?? "Could not cancel.");
    await loadOrders();
  }

  return (
    <div className="min-h-screen bg-steel">
      <NavBar email={email} />
      <main className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="font-display text-2xl font-semibold text-ink">Order tracking</h1>
        <p className="mt-1 text-sm text-ink/65">
          Order status is derived deterministically from placement time and ETA.
        </p>

        {message && (
          <p className="mt-4 rounded border border-ink/15 bg-white px-3 py-2 text-sm text-ink">
            {message}
          </p>
        )}

        <div className="mt-6 space-y-3">
          {loading ? (
            <div className="space-y-3">
              <div className="h-20 animate-pulse rounded-md border border-ink/10 bg-white/70" />
              <div className="h-20 animate-pulse rounded-md border border-ink/10 bg-white/70" />
            </div>
          ) : orders.length === 0 ? (
            <div className="rounded-md border border-ink/15 bg-white p-6 text-center text-sm text-ink/60">
              No orders yet. Place one from the Genie chat.
            </div>
          ) : (
            orders.map((order) => (
              <div
                key={order.order_id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-ink/15 bg-white p-4 shadow-sm"
              >
                <div>
                  <p className="font-display text-base font-semibold text-ink">
                    {order.restaurant_id} · <span className="tabular-nums">₹{order.total_rupees}</span>
                  </p>
                  <p className="text-xs text-ink/55 tabular-nums">
                    {order.order_id} · {new Date(order.placed_at).toLocaleString()}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`rounded px-2.5 py-1 text-xs font-semibold ${
                      order.status === "CANCELLED"
                        ? "bg-chilli/10 text-chilli"
                        : order.status === "DELIVERED"
                          ? "bg-curry/12 text-curry"
                          : "bg-turmeric/25 text-ink"
                    }`}
                  >
                    {order.status.replaceAll("_", " ")}
                  </span>

                  {order.minutes_left > 0 && order.status !== "CANCELLED" && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-ink/70 tabular-nums">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      {order.minutes_left}m
                    </span>
                  )}

                  {order.can_cancel && (
                    <button
                      type="button"
                      onClick={() => handleCancel(order.order_id)}
                      className="inline-flex items-center gap-1 rounded border border-chilli/30 px-2.5 py-1 text-xs font-medium text-chilli hover:bg-chilli/8"
                    >
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </main>
    </div>
  );
}
