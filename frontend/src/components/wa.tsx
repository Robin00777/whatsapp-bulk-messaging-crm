"use client";
import { Ban, Clock, ExternalLink, Phone, Reply } from "lucide-react";
import { Fragment } from "react";
import type { MsgStatus, TemplateComponent } from "@/lib/types";
import { cx } from "./ui";

/** WhatsApp-style delivery ticks. */
export function Ticks({ status, error, className }: { status: MsgStatus; error?: string; className?: string }) {
  if (status === "queued" || status === "sending") return <Clock className={cx("size-3.5 text-[#667781]", className)} aria-label={status === "queued" ? "Queued" : "Sending"} />;
  if (status === "cancelled") return <Ban className={cx("size-3.5 text-[#667781]", className)} aria-label="Cancelled" />;
  if (status === "failed")
    return (
      <span title={error || "Failed to send"} aria-label={`Failed: ${error || "unknown error"}`} className={cx("inline-grid size-3.5 place-items-center rounded-full bg-danger text-[10px] leading-none font-bold text-white", className)}>
        !
      </span>
    );
  if (status === "received") return null;
  const double = status === "delivered" || status === "read";
  const color = status === "read" ? "#34b7f1" : "#667781";
  return (
    <svg viewBox="0 0 18 11" className={cx("h-[11px] w-[17px]", className)} aria-label={status === "read" ? "Read" : double ? "Delivered" : "Sent"} role="img">
      <path d={double ? "M1 5.5l3.2 3.2L11 1.5" : "M4 5.5l3.2 3.2L14 1.5"} fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      {double && <path d="M7.4 8.7L14.6 1.5" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" />}
    </svg>
  );
}

/** Render WhatsApp markdown: *bold*, _italic_, ~strike~ and line breaks. */
export function WaText({ text }: { text: string }) {
  const lines = (text || "").split("\n");
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {line.split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|\{\{[^}]+\}\})/g).map((part, j) => {
            if (/^\*[^*]+\*$/.test(part)) return <strong key={j}>{part.slice(1, -1)}</strong>;
            if (/^_[^_]+_$/.test(part)) return <em key={j}>{part.slice(1, -1)}</em>;
            if (/^~[^~]+~$/.test(part)) return <s key={j}>{part.slice(1, -1)}</s>;
            if (/^\{\{[^}]+\}\}$/.test(part))
              return (
                <span key={j} className="rounded bg-brand-100/70 px-1 font-mono text-[12px] text-brand-700">
                  {part}
                </span>
              );
            return <Fragment key={j}>{part}</Fragment>;
          })}
        </Fragment>
      ))}
    </>
  );
}

export function Bubble({ dir, children, time, status, error, label, tail = true, className }: { dir: "in" | "out"; children: React.ReactNode; time?: string; status?: MsgStatus; error?: string; label?: React.ReactNode; tail?: boolean; className?: string }) {
  const out = dir === "out";
  return (
    <div className={cx("flex", out ? "justify-end" : "justify-start", className)}>
      <div
        className={cx(
          "relative max-w-[min(85%,520px)] rounded-lg px-2.5 pt-1.5 pb-1 text-[14px] leading-[1.4] text-[#111b21] shadow-[0_1px_0.5px_rgba(11,20,26,.13)]",
          out ? "bg-bubble-out" : "bg-bubble-in",
          tail && (out ? "rounded-tr-none bubble-tail-out" : "rounded-tl-none bubble-tail-in"),
          status === "failed" && "ring-1 ring-rose-300",
        )}
      >
        {label && <div className="mb-0.5 text-[11px] font-semibold tracking-wide text-brand uppercase">{label}</div>}
        <div className="break-words whitespace-pre-wrap">{children}</div>
        <div className="mt-0.5 -mb-0.5 flex items-center justify-end gap-1 text-[11px] text-[#667781]">
          {time && <span className="tnum">{time}</span>}
          {out && status && <Ticks status={status} error={error} />}
        </div>
        {status === "failed" && error && <div className="mt-1 border-t border-rose-200 pt-1 text-[11.5px] text-danger">{error}</div>}
      </div>
    </div>
  );
}

/** Preview of a Meta template as a WhatsApp message (header / body / footer / buttons). */
export function TemplateBubble({ components, values, image, className }: { components: TemplateComponent[]; values?: Record<string, string>; image?: string; className?: string }) {
  const get = (t: string) => components.find((c) => c.type?.toUpperCase() === t);
  const header = get("HEADER");
  const body = get("BODY");
  const footer = get("FOOTER");
  const buttons = get("BUTTONS")?.buttons || [];
  const fill = (text: string, prefix: string) =>
    values ? text.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (m, v) => values[`${prefix}.${v}`] || m) : text;
  const fmt = header?.format?.toUpperCase();
  return (
    <div className={cx("max-w-[300px]", className)}>
      <div className="relative rounded-lg rounded-tl-none bg-bubble-in px-2 pt-2 pb-1 text-[13.5px] leading-[1.4] text-[#111b21] shadow-[0_1px_0.5px_rgba(11,20,26,.13)] bubble-tail-in">
        {header && fmt === "IMAGE" && image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" className="mb-1.5 max-h-56 w-full rounded-md bg-[#d1d7db] object-cover" />
        )}
        {header && fmt && fmt !== "TEXT" && !(fmt === "IMAGE" && image) && (
          <div className="mb-1.5 grid aspect-[1.9] place-items-center rounded-md bg-[#d1d7db] text-[11px] font-semibold tracking-wider text-[#54656f] uppercase">{fmt.toLowerCase()}</div>
        )}
        {header?.text && (
          <p className="mb-1 px-0.5 font-bold">
            <WaText text={fill(header.text, "header")} />
          </p>
        )}
        {body?.text && (
          <p className="px-0.5 break-words whitespace-pre-wrap">
            <WaText text={fill(body.text, "body")} />
          </p>
        )}
        {footer?.text && <p className="mt-1 px-0.5 text-[12px] text-[#667781]">{footer.text}</p>}
        <p className="mt-0.5 px-0.5 text-right text-[10.5px] text-[#667781]">10:24 am</p>
      </div>
      {buttons.length > 0 && (
        <div className="mt-0.5 space-y-0.5">
          {buttons.map((b, i) => (
            <div key={i} className="flex items-center justify-center gap-1.5 rounded-lg bg-bubble-in py-2 text-[13px] font-medium text-[#027eb5] shadow-[0_1px_0.5px_rgba(11,20,26,.13)]">
              {b.type === "URL" ? <ExternalLink className="size-3.5" /> : b.type === "PHONE_NUMBER" ? <Phone className="size-3.5" /> : <Reply className="size-3.5" />}
              {b.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** A phone-like frame with the chat wallpaper, used for previews. */
export function ChatFrame({ title, sub, children, className }: { title: string; sub?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cx("overflow-hidden rounded-xl border border-line shadow-card", className)}>
      <div className="flex items-center gap-2.5 bg-[#075e54] px-3 py-2 text-white">
        <span className="grid size-7 place-items-center rounded-full bg-white/20 text-[11px] font-bold">{title.slice(0, 1).toUpperCase()}</span>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-[13px] font-semibold">{title}</p>
          {sub && <p className="truncate font-mono text-[10.5px] text-white/75">{sub}</p>}
        </div>
      </div>
      <div className="chat-wall space-y-2 px-4 py-4">{children}</div>
    </div>
  );
}
