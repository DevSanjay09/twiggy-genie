"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, MessageSquare, Receipt, Settings, User } from "lucide-react";
import { clearClientCache } from "@/lib/client-cache";

const NAV_ITEMS = [
  { href: "/", label: "Genie", icon: MessageSquare },
  { href: "/orders", label: "Orders", icon: Receipt },
  { href: "/profile", label: "Profile", icon: User },
  { href: "/settings", label: "MCP", icon: Settings },
];

export function NavBar({ email }: { email?: string }) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleLogout() {
    clearClientCache();
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-30 border-b border-ink/12 bg-steel/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-display text-lg font-semibold tracking-tight text-ink">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-curry text-xs font-bold text-white">
            T
          </span>
          <span>Twiggy Genie</span>
        </Link>

        <nav className="flex items-center gap-1" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-curry ${
                  active
                    ? "bg-ink text-steel"
                    : "text-ink/75 hover:bg-ink/6 hover:text-ink"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">{item.label}</span>
              </Link>
            );
          })}

          {email ? (
            <button
              type="button"
              onClick={handleLogout}
              title={`Sign out (${email})`}
              className="ml-1 inline-flex items-center gap-1 rounded-md border border-ink/15 px-2 py-1.5 text-xs font-medium text-ink/80 hover:bg-ink/6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-curry"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden md:inline">Sign out</span>
            </button>
          ) : (
            <Link
              href="/login"
              className="ml-1 rounded-md bg-curry px-3 py-1.5 text-xs font-semibold text-white hover:bg-curry/90"
            >
              Sign in
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
