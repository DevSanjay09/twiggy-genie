"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, KeyRound, Trash2 } from "lucide-react";
import { NavBar } from "@/components/NavBar";

interface TokenRow {
  tokenHash: string;
  label: string;
  scope: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export default function SettingsPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [label, setLabel] = useState("Cursor / Claude Desktop");
  const [newToken, setNewToken] = useState<string | null>(null);
  const [origin, setOrigin] = useState("http://localhost:3000");

  async function refresh() {
    const [pRes, tRes] = await Promise.all([fetch("/api/profile"), fetch("/api/tokens")]);
    if (pRes.status === 401 || tRes.status === 401) {
      router.push("/login");
      return;
    }
    const pData = await pRes.json();
    const tData = await tRes.json();
    setEmail(pData.email ?? "");
    setTokens(tData.tokens ?? []);
  }

  useEffect(() => {
    if (typeof window !== "undefined") setOrigin(window.location.origin);
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label }),
    });
    const data = await res.json();
    if (res.ok && data.token) {
      setNewToken(data.token);
      await refresh();
    }
  }

  async function handleRevoke(tokenHash: string) {
    await fetch("/api/tokens", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token_hash: tokenHash }),
    });
    await refresh();
  }

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: `${origin}/mcp`,
          headers: { Authorization: `Bearer ${newToken ?? "TOKEN"}` },
        },
      },
    },
    null,
    2,
  );

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          command: "npx",
          args: ["-y", "mcp-remote", `${origin}/mcp`, "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: `Bearer ${newToken ?? "TOKEN"}` },
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="min-h-screen bg-steel">
      <NavBar email={email} />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <div>
          <h1 className="font-display text-2xl font-semibold text-ink">MCP access tokens</h1>
          <p className="mt-1 text-sm text-ink/65">
            Tokens are stored hashed and shown once when created. Endpoint: <code className="rounded bg-ink/8 px-1 py-0.5 text-xs">{origin}/mcp</code>
          </p>
        </div>

        <div className="rounded-md border border-curry/25 bg-curry/6 p-4 text-sm text-ink/85">
          <p className="font-semibold text-ink">What is this page for?</p>
          <p className="mt-1 leading-relaxed text-ink/75">
            You do <strong>not</strong> need this page to order food in Twiggy Genie — just use the{" "}
            <strong>Genie</strong> tab. This page is only for power users who want to connect an
            external AI app (like <strong>Cursor</strong> or <strong>Claude Desktop</strong>) to
            search menus, manage your cart, and place orders using your same diet and allergen
            safety rules.
          </p>
        </div>

        <form onSubmit={handleCreate} className="flex flex-wrap gap-2 rounded-md border border-ink/15 bg-white p-4 shadow-sm">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Token label"
            className="min-w-48 flex-1 rounded border border-ink/20 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded bg-curry px-4 py-2 text-sm font-semibold text-white hover:bg-curry/90"
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            Create token
          </button>
        </form>

        {newToken && (
          <div className="rounded-md border border-curry/30 bg-curry/6 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-curry">
              Copy now — shown once
            </p>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 overflow-x-auto rounded border border-ink/15 bg-white px-3 py-2 text-xs">
                {newToken}
              </code>
              <button
                type="button"
                onClick={() => navigator.clipboard.writeText(newToken)}
                className="inline-flex items-center gap-1 rounded border border-ink/20 bg-white px-3 py-2 text-xs font-medium hover:bg-ink/5"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy
              </button>
            </div>
          </div>
        )}

        <section className="rounded-md border border-ink/15 bg-white p-4 shadow-sm">
          <h2 className="font-display text-base font-semibold text-ink">Active tokens</h2>
          {tokens.length === 0 ? (
            <p className="mt-2 text-sm text-ink/55">No tokens created yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-ink/10">
              {tokens.map((t) => (
                <li key={t.tokenHash} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                  <div>
                    <p className="font-medium text-ink">
                      {t.label}{" "}
                      {t.revokedAt && (
                        <span className="ml-1 rounded bg-chilli/10 px-1.5 py-0.5 text-[11px] text-chilli">
                          Revoked
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-ink/55 tabular-nums">
                      Expires {new Date(t.expiresAt).toLocaleDateString()}
                    </p>
                  </div>
                  {!t.revokedAt && (
                    <button
                      type="button"
                      onClick={() => handleRevoke(t.tokenHash)}
                      className="inline-flex items-center gap-1 rounded border border-chilli/30 px-2.5 py-1 text-xs font-medium text-chilli hover:bg-chilli/8"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Revoke
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-4 rounded-md border border-ink/15 bg-white p-4 shadow-sm">
          <h2 className="font-display text-base font-semibold text-ink">Client configuration</h2>
          <div>
            <p className="mb-1 text-xs font-semibold text-ink/70">Cursor</p>
            <pre className="overflow-x-auto rounded bg-ink p-3 text-xs text-steel">{cursorConfig}</pre>
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold text-ink/70">Claude Desktop (via mcp-remote)</p>
            <pre className="overflow-x-auto rounded bg-ink p-3 text-xs text-steel">{claudeConfig}</pre>
          </div>
        </section>
      </main>
    </div>
  );
}
