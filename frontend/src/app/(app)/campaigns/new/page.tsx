"use client";
import { ArrowLeft, ArrowRight, CalendarClock, Check, CircleAlert, FileText, Send, Tag, TriangleAlert, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ImageUpload } from "@/components/image-upload";
import { useFeature } from "@/components/session";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LinkButton, LoadingBlock, Notice, PageHeader, Select, Skeleton, cx } from "@/components/ui";
import { ChatFrame, TemplateBubble, WaText } from "@/components/wa";
import { api, errMsg } from "@/lib/api";
import { mediaUrl, money, num, phone, plural } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Audience, AudienceStats, Billing, Campaign, Template, VarSpec, WaAccount } from "@/lib/types";

const STEPS = ["Name", "Audience", "Template", "Variables", "Preview", "Send"];
type Sample = { contact: { name: string; phone: string }; text: string; error: string | null };

export default function NewCampaignPage() {
  const router = useRouter();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<Audience["mode"]>("all");
  const [tag, setTag] = useState("");
  const [ids, setIds] = useState<number[]>([]);
  // everyone matching a Contacts-page filter; the list itself stays on the server
  const [filter, setFilter] = useState<{ search: string; tag: string; status: string; count: number } | null>(null);
  const [template, setTemplate] = useState<Template | null>(null);
  const [mapping, setMapping] = useState<Record<string, VarSpec>>({});
  const [media, setMedia] = useState("");
  const [when, setWhen] = useState<"now" | "later">("now");
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const { data: tags } = useApi<{ tag: string; count: number }[]>("/api/contacts/tags");
  const { data: templates, loading: tplLoading } = useApi<Template[]>("/api/whatsapp/templates?status=APPROVED");
  const { data: fields } = useApi<string[]>("/api/contacts/fields");
  const { data: acc } = useApi<WaAccount>("/api/whatsapp/account");

  useEffect(() => {
    const raw = sessionStorage.getItem("campaign_contact_ids");
    if (raw && new URLSearchParams(window.location.search).get("from") === "contacts") {
      try {
        const list = JSON.parse(raw) as number[];
        if (list.length) {
          setIds(list);
          setMode("ids");
        }
      } catch {}
    }
    const f = sessionStorage.getItem("campaign_filter");
    if (f && new URLSearchParams(window.location.search).get("from") === "filter") {
      try {
        setFilter(JSON.parse(f));
        setMode("ids");
      } catch {}
    }
  }, []);

  const audience: Audience = useMemo(() => (mode === "ids" ? (filter ? { mode: "filter", search: filter.search, tag: filter.tag, status: filter.status } : { mode, contact_ids: ids }) : mode === "filter" ? { mode, tag } : { mode: "all" }), [mode, ids, tag, filter]);
  const picked = filter ? filter.count : ids.length;

  function pickTemplate(t: Template) {
    setTemplate(t);
    const m: Record<string, VarSpec> = {};
    t.variables.forEach((v, i) => {
      m[v.key] = i === 0 && v.key.startsWith("body.") ? { type: "field", value: "name", fallback: "Customer" } : { type: "text", value: "", fallback: "" };
    });
    setMapping(m);
    setMedia(t.header_ref || "");
  }

  const varsOk = !!template && template.variables.every((v) => {
    const s = mapping[v.key];
    return s && (s.type === "field" ? !!s.value : !!s.value.trim());
  }) && (!template.header_media || /^(https?:\/\/|media:)/.test(media.trim()));

  const canNext = [name.trim().length > 0, mode !== "filter" || !!tag, !!template, varsOk, true, when === "now" || !!at][step];

  async function create() {
    if (!template) return;
    setBusy(true);
    setErr(null);
    try {
      const c = await api<Campaign>("/api/campaigns", {
        body: { name: name.trim(), template_id: template.id, audience, variable_mapping: mapping, header_media_url: media.trim(), scheduled_at: when === "later" && at ? new Date(at).toISOString() : null },
      });
      sessionStorage.removeItem("campaign_contact_ids");
      toast(c.status === "scheduled" ? "Campaign scheduled" : "Campaign started");
      router.push(`/campaigns/${c.id}`);
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="New campaign" sub="Send an approved template to many customers at once." back={<Link href="/campaigns" className="mb-2 inline-flex items-center gap-1 text-[13px] font-semibold text-muted hover:text-ink"><ArrowLeft className="size-3.5" /> Campaigns</Link>} />

      {acc && !acc.connected && (
        <Notice tone="amber" icon={<CircleAlert />} title="WhatsApp is not connected" className="mb-5" action={<LinkButton href="/settings" size="sm" variant="primary">Connect</LinkButton>}>
          You can prepare the campaign, but it can only be sent after you connect your number.
        </Notice>
      )}

      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        {/* stepper */}
        <ol className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:gap-0 lg:overflow-visible" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s} className="relative shrink-0">
              {i < STEPS.length - 1 && <span className={cx("absolute top-9 bottom-[-4px] left-[19px] hidden w-px lg:block", i < step ? "bg-brand" : "bg-line-strong")} />}
              <button
                onClick={() => i < step && setStep(i)}
                disabled={i > step}
                aria-current={i === step ? "step" : undefined}
                className={cx("flex items-center gap-3 rounded-lg px-2 py-2 text-left text-[13.5px] font-semibold transition-colors lg:w-full", i < step && "hover:bg-sunken", i > step && "cursor-default")}
              >
                <span className={cx("tnum relative z-[1] grid size-6 shrink-0 place-items-center rounded-full text-[12px]", i < step ? "bg-brand text-white" : i === step ? "bg-frame text-white ring-4 ring-brand-100" : "bg-surface text-muted ring-1 ring-line-strong")}>
                  {i < step ? <Check className="size-3.5" /> : i + 1}
                </span>
                <span className={cx(i === step ? "text-ink" : i < step ? "text-ink-2" : "text-faint", i !== step && "hidden sm:inline")}>{s}</span>
              </button>
            </li>
          ))}
        </ol>

        <Card className="min-w-0">
          <div className="p-5 sm:p-6">
            {step === 0 && (
              <div className="max-w-md space-y-2 animate-rise">
                <h2 className="text-lg font-bold">Name your campaign</h2>
                <p className="text-sm text-muted">Only you see this. Pick something you&apos;ll recognise later.</p>
                <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Diwali offer – VIP customers" maxLength={200} aria-label="Campaign name" className="mt-3 h-11 text-[15px]" onKeyDown={(e) => e.key === "Enter" && canNext && setStep(1)} />
              </div>
            )}

            {step === 1 && (
              <div className="space-y-4 animate-rise">
                <h2 className="text-lg font-bold">Who should get it?</h2>
                <div className="grid gap-3 sm:grid-cols-3">
                  {([
                    ["all", "All contacts", "Everyone in your list", <Users key="a" />],
                    ["filter", "By tag", "Customers with one tag", <Tag key="b" />],
                    ["ids", "Selected contacts", picked ? `${plural(picked, "contact")} picked` : "Pick on the Contacts page", <Check key="c" />],
                  ] as const).map(([m, t, d, icon]) => (
                    <button
                      key={m}
                      onClick={() => setMode(m)}
                      disabled={m === "ids" && !picked}
                      aria-pressed={mode === m}
                      className={cx("rounded-lg border p-4 text-left transition-all disabled:cursor-not-allowed disabled:opacity-50", mode === m ? "border-brand bg-brand-50/60 ring-2 ring-brand/20" : "border-line hover:border-line-strong hover:bg-canvas")}
                    >
                      <span className={cx("grid size-8 place-items-center rounded-md [&>svg]:size-4", mode === m ? "bg-brand text-white" : "bg-sunken text-ink-2")}>{icon}</span>
                      <p className="mt-3 font-bold">{t}</p>
                      <p className="text-[12.5px] text-muted">{d}</p>
                    </button>
                  ))}
                </div>
                {mode === "filter" && (
                  <Field label="Tag" required className="max-w-xs">
                    {(id) => (
                      <Select id={id} value={tag} onChange={(e) => setTag(e.target.value)}>
                        <option value="">Choose a tag…</option>
                        {tags?.map((t) => <option key={t.tag} value={t.tag}>{t.tag} ({t.count})</option>)}
                      </Select>
                    )}
                  </Field>
                )}
                {mode === "ids" && !picked && <p className="text-sm text-muted">Go to <Link href="/contacts" className="font-semibold text-brand">Contacts</Link>, tick customers and press &quot;Send template to selected&quot;.</p>}
                {(mode !== "filter" || tag) && <AudienceLine audience={audience} />}
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4 animate-rise">
                <h2 className="text-lg font-bold">Choose a template</h2>
                {tplLoading ? (
                  <LoadingBlock />
                ) : !templates?.length ? (
                  <EmptyState icon={<FileText />} title="No approved templates" action={<LinkButton href="/templates" variant="primary">Go to templates</LinkButton>}>
                    Only templates approved by Meta can be sent. Create one, wait for approval, then press Sync.
                  </EmptyState>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2">
                    {templates.map((t) => (
                      <button key={t.id} onClick={() => pickTemplate(t)} aria-pressed={template?.id === t.id} className={cx("overflow-hidden rounded-lg border text-left transition-all", template?.id === t.id ? "border-brand ring-2 ring-brand/25" : "border-line hover:border-line-strong")}>
                        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                          <span className="truncate font-mono text-[13px] font-medium">{t.name}</span>
                          <span className="flex shrink-0 gap-1"><Badge tone={t.category === "MARKETING" ? "amber" : "blue"}>{t.category.toLowerCase()}</Badge><Badge>{t.language}</Badge></span>
                        </div>
                        <div className="chat-wall border-t border-line p-3"><TemplateBubble components={t.components} image={t.header_image} /></div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {step === 3 && template && (
              <div className="grid gap-6 animate-rise xl:grid-cols-[minmax(0,1fr)_300px]">
                <div className="space-y-4">
                  <div>
                    <h2 className="text-lg font-bold">Fill in the blanks</h2>
                    <p className="text-sm text-muted">Pick what goes in each {"{{ }}"} – a detail from the contact, or the same text for everyone.</p>
                  </div>
                  {template.header_media && (
                    <Field label={template.header_media === "IMAGE" ? "Header image" : `Header ${template.header_media.toLowerCase()} link`} required hint={template.header_media === "IMAGE" ? "The same image goes to everyone." : "A public https:// link. The same file goes to everyone."}>
                      {(id) => template.header_media === "IMAGE"
                        ? <ImageUpload value={media ? { ref: media, url: mediaUrl(media) } : null} onChange={(v) => setMedia(v?.ref || "")} />
                        : <Input id={id} value={media} onChange={(e) => setMedia(e.target.value)} placeholder="https://yourshop.in/diwali.mp4" />}
                    </Field>
                  )}
                  {template.variables.length === 0 && !template.header_media && <Notice tone="green" icon={<Check />}>This template has no variables. You can go to the next step.</Notice>}
                  {template.variables.map((v) => {
                    const s = mapping[v.key] || { type: "text", value: "" };
                    const sel = s.type === "field" ? `field:${s.value}` : "text";
                    return (
                      <div key={v.key} className="rounded-lg border border-line p-3.5">
                        <p className="mb-2.5 font-mono text-[12.5px] font-medium text-brand-700">{v.label}</p>
                        <div className="grid gap-2.5 sm:grid-cols-2">
                          <Select aria-label={`Source for ${v.label}`} value={sel} onChange={(e) => {
                            const val = e.target.value;
                            setMapping({ ...mapping, [v.key]: val === "text" ? { type: "text", value: "", fallback: s.fallback } : { type: "field", value: val.slice(6), fallback: s.fallback || "" } });
                          }}>
                            <option value="text">Same text for everyone</option>
                            <optgroup label="From contact">
                              <option value="field:name">Name</option>
                              <option value="field:phone">Phone</option>
                              <option value="field:email">Email</option>
                              {fields?.map((f) => <option key={f} value={`field:custom:${f}`}>{f}</option>)}
                            </optgroup>
                          </Select>
                          {s.type === "text" ? (
                            <Input aria-label={`Text for ${v.label}`} value={s.value} onChange={(e) => setMapping({ ...mapping, [v.key]: { ...s, value: e.target.value } })} placeholder="Type the text" />
                          ) : (
                            <Input aria-label={`Fallback for ${v.label}`} value={s.fallback || ""} onChange={(e) => setMapping({ ...mapping, [v.key]: { ...s, fallback: e.target.value } })} placeholder="If empty, use… (e.g. Customer)" />
                          )}
                        </div>
                        {s.type === "field" && <p className="mt-1.5 text-xs text-muted">If a contact has no {s.value.replace("custom:", "")}, we use the fallback. Without a fallback, that message fails.</p>}
                      </div>
                    );
                  })}
                </div>
                <div>
                  <p className="mb-2 text-[12px] font-bold tracking-wide text-muted uppercase">Template</p>
                  <div className="chat-wall rounded-lg p-4"><TemplateBubble components={template.components} image={mediaUrl(media)} values={Object.fromEntries(Object.entries(mapping).map(([k, s]) => [k, s.type === "text" ? s.value : `‹${s.value.replace("custom:", "")}›`]).filter(([, x]) => x))} /></div>
                </div>
              </div>
            )}

            {step === 4 && template && <PreviewStep template={template} audience={audience} mapping={mapping} media={media} />}

            {step === 5 && template && (
              <div className="max-w-xl space-y-5 animate-rise">
                <h2 className="text-lg font-bold">Ready to send</h2>
                <dl className="divide-y divide-line rounded-lg border border-line text-sm">
                  {[
                    ["Campaign", name],
                    ["Audience", mode === "all" ? "All contacts" : mode === "filter" ? `Tag: ${tag}` : plural(picked, "selected contact")],
                    ["Template", <span key="t" className="font-mono text-[13px]">{template.name}</span>],
                  ].map(([k, v]) => (
                    <div key={k as string} className="flex justify-between gap-4 px-4 py-2.5"><dt className="text-muted">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>
                  ))}
                </dl>
                <AudienceLine audience={audience} templateId={template.id} />
                <CostLine audience={audience} template={template} />
                <fieldset className="space-y-2">
                  <legend className="mb-2 text-[13px] font-semibold text-ink-2">When?</legend>
                  {(["now", "later"] as const).map((w) => (
                    <label key={w} className={cx("flex cursor-pointer items-center gap-3 rounded-lg border p-3", when === w ? "border-brand bg-brand-50/50" : "border-line")}>
                      <input type="radio" name="when" checked={when === w} onChange={() => setWhen(w)} className="size-4 accent-brand" />
                      {w === "now" ? <Send className="size-4 text-brand" /> : <CalendarClock className="size-4 text-brand" />}
                      <span className="font-semibold">{w === "now" ? "Send now" : "Schedule for later"}</span>
                    </label>
                  ))}
                  {when === "later" && <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} min={new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)} aria-label="Send at" className="max-w-xs" />}
                </fieldset>
                {err && <ErrorBox message={err} />}
              </div>
            )}
          </div>

          <footer className="flex items-center justify-between gap-2 border-t border-line bg-canvas/60 px-5 py-3 sm:px-6">
            <Button variant="ghost" onClick={() => setStep(step - 1)} disabled={step === 0} icon={<ArrowLeft className="size-4" />}>Back</Button>
            {step < STEPS.length - 1 ? (
              <Button variant="primary" onClick={() => setStep(step + 1)} disabled={!canNext}>
                Next: {STEPS[step + 1]} <ArrowRight className="size-4" />
              </Button>
            ) : (
              <Button variant="primary" size="lg" onClick={create} loading={busy} disabled={!canNext} icon={when === "now" ? <Send className="size-4" /> : <CalendarClock className="size-4" />}>
                {when === "now" ? "Send campaign" : "Schedule campaign"}
              </Button>
            )}
          </footer>
        </Card>
      </div>
    </>
  );
}

function AudienceLine({ audience, templateId }: { audience: Audience; templateId?: number }) {
  const [s, setS] = useState<AudienceStats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const key = JSON.stringify([audience, templateId]);
  useEffect(() => {
    let live = true;
    setS(null);
    api<AudienceStats>("/api/campaigns/audience", { body: { audience, template_id: templateId ?? null } })
      .then((r) => live && setS(r))
      .catch((e) => live && setErr(errMsg(e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (err) return <ErrorBox message={err} />;
  if (!s) return <Skeleton className="h-24 w-full" />;
  const over = s.remaining_today !== null && s.eligible > s.remaining_today;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
        {[
          ["Selected", s.selected, "text-ink"],
          ["Opted out (skipped)", s.suppressed_opted_out, "text-danger"],
          ["No consent (skipped)", s.no_consent_excluded, "text-warn"],
          ["Will receive", s.eligible, "text-brand"],
        ].map(([k, v, c]) => (
          <div key={k as string} className="bg-surface px-3.5 py-3">
            <p className="text-[12px] font-semibold text-muted">{k}</p>
            <p className={cx("tnum mt-0.5 text-[22px] font-extrabold", c as string)}>{num(v as number)}</p>
          </div>
        ))}
      </div>
      {s.requires_opt_in && s.no_consent_excluded > 0 && <p className="text-[12.5px] text-muted">Marketing messages only go to customers who opted in.</p>}
      {s.daily_limit !== null && (
        <p className="text-[12.5px] text-muted">
          Daily limit: <b className="tnum text-ink">{num(s.daily_limit)}</b> customers · {num(s.sent_last_24h)} used in last 24h · <b className="tnum text-ink">{num(s.remaining_today ?? 0)}</b> left
        </p>
      )}
      {over && (
        <Notice tone="amber" icon={<TriangleAlert />} title="More customers than today's limit">
          Meta lets you message {num(s.remaining_today ?? 0)} more customers now. Start the campaign once: the rest wait and go out by themselves as the limit frees up
          {s.daily_limit ? `, in about ${plural(Math.ceil((s.eligible - (s.remaining_today ?? 0)) / s.daily_limit), "more day")}` : ""}. <Link href="/settings#limit" className="font-semibold underline">How to raise the limit</Link>
        </Notice>
      )}
      {s.eligible === 0 && <Notice tone="red" icon={<CircleAlert />} title="Nobody will receive this">Check that your customers are opted in and not opted out.</Notice>}
    </div>
  );
}

function CostLine({ audience, template }: { audience: Audience; template: Template }) {
  const allowed = useFeature("billing");
  const { data: b } = useApi<Billing>(allowed ? "/api/billing" : null);
  const [eligible, setEligible] = useState<number | null>(null);
  const key = JSON.stringify([audience, template.id]);
  useEffect(() => {
    let live = true;
    api<AudienceStats>("/api/campaigns/audience", { body: { audience, template_id: template.id } }).then((r) => live && setEligible(r.eligible)).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!b || eligible === null || (b.mode === "meta" && !b.connected)) return null;
  const prepaid = b.mode === "wallet";
  const rate = b.rates[template.category.toUpperCase()];
  if (!rate) return <p className="text-[12.5px] text-muted">The cost estimate appears after your first paid {template.category.toLowerCase()} messages. Meta charges your card for each delivered message.</p>;
  const cost = eligible * rate;
  const left = b.mode === "wallet" ? b.balance : b.budget.remaining;
  const waits = b.mode === "wallet" || b.budget.stop_at_budget;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-lg border border-line px-4 py-3 text-sm">
        <span className="text-muted">Estimated cost<span className="block text-[12px]">{num(eligible)} × {money(rate, b.currency)}{prepaid ? " per message" : ", your recent average"}</span></span>
        <b className="tnum text-lg">{!prepaid && "≈ "}{money(cost, b.currency)}</b>
      </div>
      {left !== null && cost > left && (
        <Notice tone="amber" icon={<TriangleAlert />} title={prepaid ? "More than your balance" : "More than your budget left this month"}>
          You have {money(left, b.currency)} left. {waits ? (prepaid ? "When it is used up, the rest wait until balance is added." : "When it is used up, the rest of the messages wait.") : "Sending will continue past your budget."}
        </Notice>
      )}
    </div>
  );
}

function PreviewStep({ template, audience, mapping, media }: { template: Template; audience: Audience; mapping: Record<string, VarSpec>; media: string }) {
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<{ samples: Sample[] }>("/api/campaigns/preview", { body: { template_id: template.id, audience, variable_mapping: mapping, header_media_url: media.trim() } })
      .then((r) => setSamples(r.samples))
      .catch((e) => setErr(errMsg(e)));
  }, [template.id, audience, mapping, media]);
  return (
    <div className="space-y-5 animate-rise">
      <div>
        <h2 className="text-lg font-bold">Preview</h2>
        <p className="text-sm text-muted">How the message looks for the first few customers.</p>
      </div>
      {err && <ErrorBox message={err} />}
      {!samples && !err && <div className="grid gap-4 md:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-48" />)}</div>}
      {samples && samples.length === 0 && <Notice tone="amber" icon={<CircleAlert />}>No customers in this audience to preview.</Notice>}
      {samples && samples.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {samples.map((s, i) => (
            <ChatFrame key={i} title={s.contact.name || phone(s.contact.phone)} sub={phone(s.contact.phone)}>
              {s.error ? (
                <Notice tone="red" icon={<CircleAlert />} title="Will fail for this customer">{s.error}</Notice>
              ) : (
                <div className="relative max-w-[95%] rounded-lg rounded-tl-none bg-bubble-in px-2.5 py-1.5 text-[13.5px] leading-[1.4] text-[#111b21] shadow-[0_1px_0.5px_rgba(11,20,26,.13)] bubble-tail-in">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {template.header_media === "IMAGE" && mediaUrl(media) && <img src={mediaUrl(media)} alt="" className="mb-1.5 max-h-48 w-full rounded-md object-cover" />}
                  <p className="break-words whitespace-pre-wrap"><WaText text={s.text.replace(/^\[image\]\n?/, "")} /></p>
                </div>
              )}
            </ChatFrame>
          ))}
        </div>
      )}
      <AudienceLine audience={audience} templateId={template.id} />
    </div>
  );
}
