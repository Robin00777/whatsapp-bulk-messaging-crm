"use client";
import { Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { Contact } from "@/lib/types";
import { Checkbox, Field, Input } from "./ui";

export type ContactDraft = { name: string; phone: string; email: string; tags: string; custom: [string, string][]; opted_in: boolean; consent_source: string };

export function draftFrom(c?: Contact): ContactDraft {
  return {
    name: c?.name || "",
    phone: c ? "+" + c.phone : "",
    email: c?.email || "",
    tags: (c?.tags || []).join(", "),
    custom: Object.entries(c?.custom_fields || {}),
    opted_in: c?.opted_in || false,
    consent_source: c?.consent_source || "",
  };
}

export function draftPayload(d: ContactDraft) {
  return {
    name: d.name.trim(),
    email: d.email.trim() || null,
    tags: d.tags.split(",").map((t) => t.trim()).filter(Boolean),
    custom_fields: Object.fromEntries(d.custom.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v])),
    opted_in: d.opted_in,
    consent_source: d.consent_source.trim(),
  };
}

export function ContactFields({ d, set, isNew, optedOut }: { d: ContactDraft; set: (d: ContactDraft) => void; isNew: boolean; optedOut?: boolean }) {
  const [, force] = useState(0);
  return (
    <div className="space-y-4">
      <Field label="Name">{(id) => <Input id={id} value={d.name} onChange={(e) => set({ ...d, name: e.target.value })} placeholder="Priya Sharma" />}</Field>
      <Field label="WhatsApp number" required={isNew} hint={isNew ? "Without country code, we add +91 (your default)." : "Phone numbers can't be changed. Delete and re-add instead."}>
        {(id) => <Input id={id} value={d.phone} disabled={!isNew} onChange={(e) => set({ ...d, phone: e.target.value })} placeholder="98765 43210" inputMode="tel" className="font-mono" />}
      </Field>
      <Field label="Email">{(id) => <Input id={id} type="email" value={d.email} onChange={(e) => set({ ...d, email: e.target.value })} placeholder="optional" />}</Field>
      <Field label="Tags" hint="Separate with commas, e.g. vip, mumbai">
        {(id) => <Input id={id} value={d.tags} onChange={(e) => set({ ...d, tags: e.target.value })} />}
      </Field>
      <div>
        <p className="mb-1.5 text-[13px] font-semibold text-ink-2">Custom fields</p>
        <div className="space-y-2">
          {d.custom.map(([k, v], i) => (
            <div key={i} className="flex gap-2">
              <Input aria-label="Field name" value={k} placeholder="city" onChange={(e) => { const c = [...d.custom]; c[i] = [e.target.value, v]; set({ ...d, custom: c }); }} className="w-2/5" />
              <Input aria-label="Value" value={v} placeholder="Pune" onChange={(e) => { const c = [...d.custom]; c[i] = [k, e.target.value]; set({ ...d, custom: c }); }} />
              <button type="button" aria-label="Remove field" onClick={() => { set({ ...d, custom: d.custom.filter((_, j) => j !== i) }); force((n) => n + 1); }} className="rounded-md px-2 text-muted hover:bg-sunken hover:text-danger">
                {d.custom.length > 0 ? <Trash2 className="size-4" /> : <X className="size-4" />}
              </button>
            </div>
          ))}
          <button type="button" onClick={() => set({ ...d, custom: [...d.custom, ["", ""]] })} className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand hover:underline">
            <Plus className="size-3.5" /> Add field
          </button>
        </div>
      </div>
      <div className="rounded-lg border border-line bg-canvas p-3">
        <Checkbox
          checked={d.opted_in}
          disabled={optedOut}
          onChange={(v) => set({ ...d, opted_in: v })}
          label="This customer agreed to get WhatsApp messages"
          description={optedOut ? "This customer opted out. They must message you to opt back in." : "Marketing templates are only sent to opted-in customers."}
        />
        {d.opted_in && !optedOut && (
          <Input className="mt-2.5" aria-label="Consent source" value={d.consent_source} onChange={(e) => set({ ...d, consent_source: e.target.value })} placeholder="Where? e.g. shop counter form, website" />
        )}
      </div>
    </div>
  );
}
