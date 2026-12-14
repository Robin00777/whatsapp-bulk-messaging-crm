"use client";
import { useState } from "react";
import { money } from "@/lib/format";

const day = (s: string, o: Intl.DateTimeFormatOptions) => new Date(s + "T00:00:00").toLocaleDateString("en-IN", o);

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 4, 5, 10].map((m) => m * p).find((m) => m >= v) ?? 10 * p;
}

/** One column per day; a single series, so no legend. */
export function SpendChart({ series, currency }: { series: { date: string; cost: number }[]; currency: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = 220, padL = 52, padB = 22, padT = 10;
  const max = niceMax(Math.max(0, ...series.map((r) => r.cost)));
  const innerW = W - padL - 6, innerH = H - padB - padT;
  const step = innerW / Math.max(1, series.length);
  const bw = Math.max(3, Math.min(16, step - 4));
  const y = (v: number) => padT + innerH - (v / max) * innerH;
  const mid = (i: number) => padL + step * i + step / 2;
  const total = series.reduce((s, r) => s + r.cost, 0);
  const h = hover !== null ? series[hover] : null;

  if (!total) return <p className="py-12 text-center text-sm text-muted">No paid messages in this period.</p>;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Spend per day, ${money(total, currency)} in total`} onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((g) => (
          <g key={g}>
            <line x1={padL} x2={W - 6} y1={y(max * g)} y2={y(max * g)} className="stroke-line" />
            <text x={padL - 8} y={y(max * g) + 3.5} textAnchor="end" className="tnum fill-muted text-[10px]">{money(max * g, currency)}</text>
          </g>
        ))}
        {series.map((r, i) => {
          const top = y(r.cost), x = mid(i) - bw / 2, rad = Math.min(4, bw / 2, y(0) - top);
          return (
            <g key={r.date}>
              <rect x={padL + step * i} y={padT} width={step} height={innerH} className={hover === i ? "fill-sunken" : "fill-transparent"} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
              {r.cost > 0 && <path d={`M${x},${y(0)}V${top + rad}q0,${-rad} ${rad},${-rad}H${x + bw - rad}q${rad},0 ${rad},${rad}V${y(0)}Z`} className="fill-brand" pointerEvents="none" />}
              {(series.length - 1 - i) % 5 === 0 && <text x={mid(i)} y={H - 6} textAnchor="middle" className="fill-muted text-[10px]">{day(r.date, { day: "numeric", month: "short" })}</text>}
            </g>
          );
        })}
      </svg>
      {h && hover !== null && (
        <div className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg border border-line bg-surface px-3 py-2 text-[12px] whitespace-nowrap shadow-pop" style={{ left: `${Math.min(90, Math.max(10, (mid(hover) / W) * 100))}%` }}>
          <p className="tnum font-bold">{money(h.cost, currency)}</p>
          <p className="text-muted">{day(h.date, { weekday: "short", day: "numeric", month: "short" })}</p>
        </div>
      )}
    </div>
  );
}
