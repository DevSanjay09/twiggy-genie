"use client";

import { AlertTriangle, Check, Clock, ShieldCheck, Users, X } from "lucide-react";

export interface DocketItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price_rupees: number;
  line_total_rupees: number;
  veg_type?: string;
}

export interface DocketCart {
  restaurant_name: string | null;
  restaurant_id: string | null;
  items: DocketItem[];
  total_rupees: number;
  eta_minutes: number;
  active_constraints: {
    diet: string;
    allergens: string[];
    max_total_rupees?: number;
  };
  warnings: string[];
}

export interface DocketPreview {
  confirmation_id: string;
  total_rupees: number;
  eta_minutes: number;
  restaurant_name: string;
  required_acks: string[];
  expires_at: string;
}

function VegMark({ vegType }: { vegType?: string }) {
  if (vegType === "nonveg") return <span className="nonveg-mark" title="Non-veg" aria-label="Non-veg" />;
  if (vegType === "egg") return <span className="egg-mark" title="Contains egg" aria-label="Egg" />;
  return <span className="veg-mark" title="Veg" aria-label="Veg" />;
}

export function DocketPanel({
  cart,
  preview,
  busy,
  onConfirm,
  onCancel,
  onStartGroup,
}: {
  cart: DocketCart | null;
  preview: DocketPreview | null;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onStartGroup?: () => void;
}) {
  const items = cart?.items ?? [];

  return (
    <aside className="flex flex-col rounded-md border border-ink/15 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-dashed border-ink/20 px-4 py-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink/55">
            Kitchen Docket
          </p>
          <h2 className="font-display text-base font-semibold text-ink">
            {cart?.restaurant_name ?? "No active order"}
          </h2>
        </div>
        {cart && cart.eta_minutes > 0 && (
          <span className="inline-flex items-center gap-1 rounded bg-turmeric/25 px-2 py-0.5 text-xs font-semibold text-ink tabular-nums">
            <Clock className="h-3 w-3" aria-hidden="true" />
            {cart.eta_minutes}m
          </span>
        )}
      </div>

      {cart && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-ink/10 bg-steel/60 px-4 py-2 text-xs">
          <ShieldCheck className="h-3.5 w-3.5 text-curry" aria-hidden="true" />
          <span className="font-medium capitalize">{cart.active_constraints.diet}</span>
          {cart.active_constraints.allergens.map((a) => (
            <span
              key={a}
              className="rounded border border-chilli/30 bg-chilli/8 px-1.5 py-0.5 font-medium text-chilli"
            >
              No {a.replace("_", " ")}
            </span>
          ))}
          {cart.active_constraints.max_total_rupees !== undefined && (
            <span className="rounded border border-ink/15 bg-white px-1.5 py-0.5 tabular-nums">
              Cap ₹{cart.active_constraints.max_total_rupees}
            </span>
          )}
        </div>
      )}

      <div className="flex-1 px-4 py-3">
        {items.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink/55">
            Your docket is empty. Ask Genie for something safe to eat.
          </p>
        ) : (
          <ul className="divide-y divide-dashed divide-ink/12">
            {items.map((item) => (
              <li key={item.dish_id} className="flex items-start justify-between gap-2 py-2.5 text-sm">
                <div className="flex items-start gap-2">
                  <div className="mt-0.5">
                    <VegMark vegType={item.veg_type} />
                  </div>
                  <div>
                    <p className="font-medium leading-snug text-ink">
                      {item.quantity} × {item.name}
                    </p>
                    <p className="text-[11px] text-ink/50 tabular-nums">
                      {item.dish_id} · ₹{item.unit_price_rupees} each
                    </p>
                  </div>
                </div>
                <span className="font-semibold text-ink tabular-nums">₹{item.line_total_rupees}</span>
              </li>
            ))}
          </ul>
        )}

        {cart && cart.warnings.length > 0 && (
          <div className="mt-3 space-y-1.5 rounded border border-chilli/30 bg-chilli/8 p-2.5 text-xs text-chilli">
            {cart.warnings.map((w) => (
              <p key={w} className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{w.replaceAll("_", " ")}</span>
              </p>
            ))}
          </div>
        )}
      </div>

      {cart && items.length > 0 && (
        <div className="border-t border-dashed border-ink/20 px-4 py-3">
          <div className="flex items-center justify-between text-sm font-semibold text-ink">
            <span>Total</span>
            <span className="text-base tabular-nums">₹{cart.total_rupees}</span>
          </div>
          {onStartGroup && cart.restaurant_id && (
            <button
              type="button"
              disabled={busy}
              onClick={onStartGroup}
              className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded border border-ink/20 bg-steel px-3 py-1.5 text-xs font-medium text-ink hover:bg-ink/6 disabled:opacity-50"
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              Share group order link
            </button>
          )}
          {preview && (
            <div className="mt-3 space-y-2 rounded border border-curry/25 bg-curry/6 p-2.5">
              <p className="text-xs font-medium text-ink">
                Ready to place at {preview.restaurant_name} for{" "}
                <strong className="tabular-nums">₹{preview.total_rupees}</strong> ({preview.eta_minutes} min).
              </p>
              {preview.required_acks.length > 0 && (
                <p className="text-xs font-semibold text-chilli">
                  Second confirmation needed ({preview.required_acks.join(", ")}). Type &ldquo;confirm ₹{preview.total_rupees}&rdquo; to proceed.
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onConfirm}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded bg-curry px-3 py-2 text-xs font-semibold text-white hover:bg-curry/90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-curry"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Confirm ₹{preview.total_rupees}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onCancel}
                  className="inline-flex items-center justify-center gap-1 rounded border border-ink/20 bg-white px-3 py-2 text-xs font-medium text-ink hover:bg-ink/5 disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
