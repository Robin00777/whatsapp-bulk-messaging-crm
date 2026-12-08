"use client";
import { LogOut, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { logout, useMe } from "./session";
import { cx } from "./ui";

export type NavItem = { href: string; label: string; icon: React.ReactNode; badge?: number; exact?: boolean; section?: string };

export function BrandMark({ className }: { className?: string }) {
  return (
    <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg bg-brand text-white shadow-[inset_0_-2px_0_rgba(0,0,0,.18)]", className)} aria-hidden>
      <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 19.5l1.3-3.9A8 8 0 1 1 8.4 18.7L4 19.5z" />
        <path d="M9 11.5l2 2 4-4" />
      </svg>
    </span>
  );
}

function isActive(path: string, item: NavItem, all: NavItem[]) {
  if (item.exact) return path === item.href;
  if (!(path === item.href || path.startsWith(item.href + "/"))) return false;
  // prefer the most specific match (e.g. /contacts/import over /contacts)
  return !all.some((o) => o !== item && o.href.length > item.href.length && (path === o.href || path.startsWith(o.href + "/")));
}

export function Shell({ nav, title, subtitle, children }: { nav: NavItem[]; title: string; subtitle: string; children: React.ReactNode }) {
  const me = useMe();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);

  const sidebar = (
    <div className="flex h-full flex-col bg-frame text-frame-text">
      <div className="flex items-center gap-2.5 px-4 pt-5 pb-4">
        <BrandMark />
        <div className="min-w-0 leading-tight">
          <p className="truncate text-[14px] font-bold text-white">{title}</p>
          <p className="truncate text-[11.5px] text-frame-text/70">{subtitle}</p>
        </div>
      </div>
      <nav className="scroll-thin flex-1 overflow-y-auto px-2.5 pb-4" aria-label="Main">
        {nav.map((item, i) => {
          const active = isActive(path, item, nav);
          return (
            <div key={item.href}>
              {item.section && (i === 0 || nav[i - 1].section !== item.section) && (
                <p className="mt-5 mb-1.5 px-2.5 text-[10.5px] font-bold tracking-[0.12em] text-frame-text/45 uppercase">{item.section}</p>
              )}
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "group relative mb-0.5 flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] font-medium transition-colors",
                  active ? "bg-frame-2 text-white" : "text-frame-text/85 hover:bg-white/[.04] hover:text-white",
                )}
              >
                {active && <span className="absolute top-2 bottom-2 -left-2.5 w-[3px] rounded-r bg-emerald-400" />}
                <span className={cx("[&>svg]:size-[17px]", active ? "text-emerald-300" : "text-frame-text/60 group-hover:text-frame-text")}>{item.icon}</span>
                <span className="flex-1">{item.label}</span>
                {!!item.badge && (
                  <span className="tnum min-w-5 rounded-full bg-emerald-400 px-1.5 text-center text-[11px] leading-5 font-bold text-frame">{item.badge > 99 ? "99+" : item.badge}</span>
                )}
              </Link>
            </div>
          );
        })}
      </nav>
      <div className="border-t border-frame-line p-3">
        <div className="flex items-center gap-2.5 rounded-md px-1.5 py-1">
          <span className="grid size-8 place-items-center rounded-full bg-frame-2 text-[12px] font-bold text-emerald-200 ring-1 ring-frame-line">
            {(me.name || me.email).slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[13px] font-semibold text-white">{me.name || me.email.split("@")[0]}</p>
            <p className="truncate text-[11.5px] text-frame-text/65">{me.role === "super_admin" ? "Super admin" : me.role === "owner" ? "Owner" : "Team member"}</p>
          </div>
          <button onClick={logout} title="Log out" aria-label="Log out" className="rounded-md p-1.5 text-frame-text/70 hover:bg-white/5 hover:text-white">
            <LogOut className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:pl-[244px]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[244px] lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-frame/60 animate-fade" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[264px] max-w-[85vw] shadow-pop animate-rise">
            {sidebar}
            <button onClick={() => setOpen(false)} aria-label="Close menu" className="absolute top-5 right-3 rounded-md p-1 text-frame-text hover:bg-white/10">
              <X className="size-5" />
            </button>
          </aside>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-canvas/95 px-4 backdrop-blur-sm sm:px-6 lg:px-8">
        <button onClick={() => setOpen(true)} aria-label="Open menu" className="-ml-1 rounded-md p-1.5 text-ink-2 hover:bg-sunken lg:hidden">
          <Menu className="size-5" />
        </button>
        <p className="min-w-0 flex-1 truncate text-[13px] text-muted">
          <span className="font-semibold text-ink">{title}</span>
          <span className="mx-2 text-line-strong">/</span>
          {me.email}
        </p>
        <button onClick={logout} className="hidden items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-semibold text-ink-2 hover:bg-sunken sm:inline-flex">
          <LogOut className="size-4" /> Log out
        </button>
      </header>
      <main className="mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
    </div>
  );
}
