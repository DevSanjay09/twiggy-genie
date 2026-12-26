"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CITIES, DIETS } from "@/core/types";

const ALLERGEN_OPTIONS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish", "fish"];

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState<string>("Bengaluru");
  const [diet, setDiet] = useState<string>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
      const payload =
        mode === "login"
          ? { email, password }
          : {
              email,
              password,
              city,
              diet,
              allergens,
              ...(budget.trim() ? { budget: Number(budget) } : {}),
            };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? "Authentication failed.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Network error. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
      <div className="rounded-md border border-ink/15 bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded bg-curry font-display text-sm font-bold text-white">
            T
          </span>
          <div>
            <h1 className="font-display text-xl font-semibold text-ink">Twiggy Genie</h1>
            <p className="text-xs text-ink/60">Guarded food ordering over chat and MCP</p>
          </div>
        </div>

        <div className="mb-4 grid grid-cols-2 rounded border border-ink/15 bg-steel p-0.5 text-sm">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`rounded py-1.5 font-medium ${mode === "login" ? "bg-white text-ink shadow-xs" : "text-ink/65"}`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => setMode("signup")}
            className={`rounded py-1.5 font-medium ${mode === "signup" ? "bg-white text-ink shadow-xs" : "text-ink/65"}`}
          >
            Create account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink/85">Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded border border-ink/20 px-3 py-2 text-sm focus:border-curry focus:outline-none"
            />
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-ink/85">Password</span>
            <input
              type="password"
              required
              minLength={mode === "signup" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded border border-ink/20 px-3 py-2 text-sm focus:border-curry focus:outline-none"
            />
          </label>

          {mode === "signup" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-sm">
                  <span className="mb-1 block font-medium text-ink/85">City</span>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full rounded border border-ink/20 bg-white px-2.5 py-2 text-sm focus:border-curry focus:outline-none"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-sm">
                  <span className="mb-1 block font-medium text-ink/85">Diet</span>
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value)}
                    className="w-full rounded border border-ink/20 bg-white px-2.5 py-2 text-sm capitalize focus:border-curry focus:outline-none"
                  >
                    {DIETS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block text-sm">
                <span className="mb-1 block font-medium text-ink/85">Optional budget cap (₹)</span>
                <input
                  type="number"
                  min={1}
                  placeholder="No cap"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  className="w-full rounded border border-ink/20 px-3 py-2 text-sm tabular-nums focus:border-curry focus:outline-none"
                />
              </label>

              <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-ink/85">Allergens</legend>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGEN_OPTIONS.map((a) => {
                    const active = allergens.includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a)}
                        className={`rounded border px-2.5 py-1 text-xs font-medium capitalize ${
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
            </>
          )}

          {error && (
            <p className="rounded border border-chilli/30 bg-chilli/8 px-3 py-2 text-xs font-medium text-chilli">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded bg-curry py-2.5 text-sm font-semibold text-white hover:bg-curry/90 disabled:opacity-50"
          >
            {busy ? "Please wait..." : mode === "login" ? "Sign in" : "Create account"}
          </button>
        </form>
      </div>
    </main>
  );
}
