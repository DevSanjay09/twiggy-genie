"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { NavBar } from "@/components/NavBar";
import { CITIES, DIETS } from "@/core/types";
import { readClientCache, writeClientCache } from "@/lib/client-cache";

interface CachedProfile {
  email?: string;
  city?: string;
  address?: string;
  diet?: string;
  allergens?: string[];
  budget_rupees?: number | null;
}

const ALLERGEN_OPTIONS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish", "fish"];

export default function ProfilePage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const cached = readClientCache<CachedProfile>("profile");
    if (cached) {
      setEmail(cached.email ?? "");
      setCity(cached.city ?? "Bengaluru");
      setAddress(cached.address ?? "");
      setDiet(cached.diet ?? "veg");
      setAllergens(Array.isArray(cached.allergens) ? cached.allergens : []);
      setBudget(
        cached.budget_rupees !== null && cached.budget_rupees !== undefined
          ? String(cached.budget_rupees)
          : "",
      );
    }

    fetch("/api/profile").then(async (res) => {
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      const data = (await res.json()) as CachedProfile;
      writeClientCache("profile", data);
      setEmail(data.email ?? "");
      setCity(data.city ?? "Bengaluru");
      setAddress(data.address ?? "");
      setDiet(data.diet ?? "veg");
      setAllergens(Array.isArray(data.allergens) ? data.allergens : []);
      setBudget(data.budget_rupees !== null && data.budget_rupees !== undefined ? String(data.budget_rupees) : "");
    });
  }, [router]);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    const res = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        city,
        address,
        diet,
        allergens,
        budget: budget.trim() ? Number(budget) : null,
      }),
    });
    if (res.ok) {
      const updated = (await res.json()) as CachedProfile;
      writeClientCache("profile", updated);
    }
    setBusy(false);
    setStatus(res.ok ? "Profile saved. Allergen floor updated." : "Failed to save profile.");
  }

  return (
    <div className="min-h-screen bg-steel">
      <NavBar email={email} />
      <main className="mx-auto max-w-2xl px-4 py-8">
        <h1 className="font-display text-2xl font-semibold text-ink">Profile & safety floor</h1>
        <p className="mt-1 text-sm text-ink/65">
          Allergens can only be removed here — never through chat or MCP tools.
        </p>

        <form
          onSubmit={handleSave}
          className="mt-6 space-y-4 rounded-md border border-ink/15 bg-white p-5 shadow-sm"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-ink/85">City</span>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded border border-ink/20 bg-white px-3 py-2 text-sm"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>

            <label className="block text-sm">
              <span className="mb-1 block font-medium text-ink/85">Diet</span>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value)}
                className="w-full rounded border border-ink/20 bg-white px-3 py-2 text-sm capitalize"
              >
                {DIETS.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </label>
          </div>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink/85">Delivery address</span>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Defaults to city centroid when empty"
              className="w-full rounded border border-ink/20 px-3 py-2 text-sm"
            />
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink/85">Budget warning cap (₹)</span>
            <input
              type="number"
              min={1}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder="Optional"
              className="w-full rounded border border-ink/20 px-3 py-2 text-sm tabular-nums"
            />
          </label>

          <fieldset>
            <legend className="mb-2 text-sm font-medium text-ink/85">Allergens</legend>
            <div className="flex flex-wrap gap-2">
              {ALLERGEN_OPTIONS.map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={`rounded border px-3 py-1.5 text-xs font-medium capitalize ${
                      active
                        ? "border-chilli bg-chilli text-white"
                        : "border-ink/20 bg-steel text-ink/80"
                    }`}
                  >
                    {a.replace("_", " ")}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {status && (
            <p className="text-sm font-medium text-curry">{status}</p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="rounded bg-curry px-4 py-2 text-sm font-semibold text-white hover:bg-curry/90 disabled:opacity-50"
          >
            {busy ? "Saving..." : "Save profile"}
          </button>
        </form>
      </main>
    </div>
  );
}
