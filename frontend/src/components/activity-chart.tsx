"use client";
import { useState } from "react";
import type { Dashboard } from "@/lib/types";
import { num } from "@/lib/format";
import { cx } from "./ui";

type Row = Dashboard["series"][number];

const LEGEND = [
  { key: "sent", label: "Sent", cls: "bg-brand-100" },
  { key: "delivered", label: "Delivered", cls: "bg-brand" },
  { key: "read", label: "Read", cls: "bg-readblue" },
  { key: "received", label: "Replies", cls: "bg-warn" },
] as const;

/** Nested columns per day: read ⊂ delivered ⊂ sent; replies as an amber line. */
export function ActivityChart({ series }: { series: Row[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = 220, padL = 34, padB = 22, padT = 10;
  const max = Math.max(4, ...series.map((r) => Math.max(r.sent + r.failed, r.received)));
  const nice = Math.ceil(max / 4) * 4;
  const innerW = W - padL - 6, innerH = H - padB - padT;
  const step = innerW / Math.max(1, series.length);
  const bw = Math.max(3, Math.min(16, step * 0.62));
  const y = (v: number) => padT + innerH - (v / nice) * innerH;
  const cxAt = (i: number) => padL + step * i + step / 2;
  const line = series.map((r, i) => `${i ? "L" : "M"}${cxAt(i).toFixed(1)},${y(r.received).toFixed(1)}`).join(" ");
  const h = hover !== null ? series[hover] : null;

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1">
        {LEGEND.map((l) => (
          <span key={l.key} className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted">
            <span className={cx("size-2.5 rounded-[3px]", l.cls)} />
            {l.label}
          </span>
        ))}
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Messages per day for the last 30 days" onMouseLeave={() => setHover(null)}>
          {[0, 1, 2, 3, 4].map((g) => {
            const v = (nice / 4) * g;
            return (
              <g key={g}>
                <line x1={padL} x2={W - 6} y1={y(v)} y2={y(v)} stroke="#e4e4dd" strokeDasharray={g ? "3 4" : undefined} />
                <text x={padL - 8} y={y(v) + 3.5} textAnchor="end" className="fill-[#8a938f] text-[10px]" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {num(v)}
                </text>
              </g>
            );
          })}
          {series.map((r, i) => {
            const x = cxAt(i) - bw / 2;
            return (
              <g key={r.date}>
                <rect x={padL + step * i} y={padT} width={step} height={innerH} fill={hover === i ? "#f1f1ec" : "transparent"} onMouseEnter={() => setHover(i)} />
                {r.sent > 0 && <rect x={x} y={y(r.sent)} width={bw} height={y(0) - y(r.sent)} rx={2} fill="#cfe8de" pointerEvents="none" />}
                {r.delivered > 0 && <rect x={x} y={y(r.delivered)} width={bw} height={y(0) - y(r.delivered)} rx={2} fill="#0f7a5c" pointerEvents="none" />}
                {r.read > 0 && <rect x={x + bw * 0.2} y={y(r.read)} width={bw * 0.6} height={y(0) - y(r.read)} rx={1.5} fill="#34b7f1" pointerEvents="none" />}
                {r.failed > 0 && <rect x={x} y={y(r.sent + r.failed)} width={bw} height={y(0) - y(r.failed)} rx={1} fill="#be123c" opacity={0.85} pointerEvents="none" />}
                {(i % 5 === 0 || i === series.length - 1) && (
                  <text x={cxAt(i)} y={H - 6} textAnchor="middle" className="fill-[#8a938f] text-[10px]">
                    {new Date(r.date + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                  </text>
                )}
              </g>
            );
          })}
          <path d={line} fill="none" stroke="#b45309" strokeWidth={1.6} strokeLinejoin="round" pointerEvents="none" />
          {series.map((r, i) => r.received > 0 && <circle key={i} cx={cxAt(i)} cy={y(r.received)} r={2.4} fill="#fff" stroke="#b45309" strokeWidth={1.4} pointerEvents="none" />)}
        </svg>
        {h && hover !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 w-40 -translate-x-1/2 rounded-lg border border-line bg-surface px-3 py-2 text-[12px] shadow-pop"
            style={{ left: `${Math.min(88, Math.max(12, (cxAt(hover) / W) * 100))}%` }}
          >
            <p className="mb-1 font-bold">{new Date(h.date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}</p>
            {[
              ["Sent", h.sent],
              ["Delivered", h.delivered],
              ["Read", h.read],
              ["Failed", h.failed],
              ["Replies", h.received],
            ].map(([k, v]) => (
              <p key={k as string} className="flex justify-between text-muted">
                {k} <span className="tnum font-semibold text-ink">{num(v as number)}</span>
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
