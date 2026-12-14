/** Backend datetimes may be naive (UTC) — treat strings without an offset as UTC. */
export function toDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const hasTz = /[zZ]|[+-]\d\d:?\d\d$/.test(s);
  const d = new Date(hasTz ? s : s + "Z");
  return isNaN(d.getTime()) ? null : d;
}

const nf = new Intl.NumberFormat("en-IN");
export const num = (n: number | null | undefined) => nf.format(n ?? 0);
export const pct = (n: number | null | undefined) => `${(n ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;

/** Small amounts keep more decimals (one message can cost Rs 0.115). */
export function money(n: number, currency = "INR"): string {
  const max = n !== 0 && Math.abs(n) < 1 ? 3 : 2;
  return n.toLocaleString("en-IN", { style: "currency", currency, minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: max });
}

/** "media:12" is an image stored by us; anything else is already a link. */
export const mediaUrl = (ref: string) => (ref.startsWith("media:") ? `/api/media/${ref.slice(6)}` : ref);

export function categoryName(c: string): string {
  const s = c.replace(/_/g, " ").toLowerCase();
  return s === "service" ? "Replies (service)" : s.charAt(0).toUpperCase() + s.slice(1);
}

export function dateTime(s: string | null | undefined): string {
  const d = toDate(s);
  return d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
}

export function dateOnly(s: string | null | undefined): string {
  const d = toDate(s);
  return d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
}

export function timeOnly(s: string | null | undefined): string {
  const d = toDate(s);
  return d ? d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "";
}

/** Chat-list style: time today, "Yesterday", weekday this week, else date. */
export function shortWhen(s: string | null | undefined): string {
  const d = toDate(s);
  if (!d) return "";
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = d.getTime();
  if (t >= startToday) return timeOnly(s);
  if (t >= startToday - 86400000) return "Yesterday";
  if (t >= startToday - 6 * 86400000) return d.toLocaleDateString("en-IN", { weekday: "short" });
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export function dayLabel(s: string): string {
  const d = toDate(s);
  if (!d) return "";
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= startToday) return "Today";
  if (d.getTime() >= startToday - 86400000) return "Yesterday";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

export function relative(s: string | null | undefined): string {
  const d = toDate(s);
  if (!d) return "Never";
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "Just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} hr ago`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} days ago`;
  return dateOnly(s);
}

/** Stored phones are digits with country code (e.g. 919876543210). */
export function phone(p: string | null | undefined): string {
  if (!p) return "";
  const d = p.replace(/\D/g, "");
  if (d.startsWith("91") && d.length === 12) return `+91 ${d.slice(2, 7)} ${d.slice(7)}`;
  return `+${d}`;
}

export function initials(name: string, fallback = "?"): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return fallback;
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function plural(n: number, one: string, many = one + "s") {
  return `${num(n)} ${n === 1 ? one : many}`;
}
