"use client";
import { ArrowLeft, CircleCheck, FileSpreadsheet, History, RotateCcw, Upload, Users } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, Checkbox, EmptyState, ErrorBox, Field, Input, LinkButton, LoadingBlock, Mono, Notice, PageHeader, Select, Switch, Table, Td, Th, cx } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { dateTime, num, phone } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { ImportJob, ImportPreview, ImportResult } from "@/lib/types";

type Mapping = { phone: string; name: string; email: string; tags: string; opt_in: string };
const STEPS = ["Upload file", "Match columns", "Done"];

export default function ImportPage() {
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<Mapping>({ phone: "", name: "", email: "", tags: "", opt_in: "" });
  const [custom, setCustom] = useState<Set<string>>(new Set());
  const [tags, setTags] = useState("");
  const [consent, setConsent] = useState(false);
  const [source, setSource] = useState("");
  const [updateExisting, setUpdateExisting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const history = useApi<ImportJob[]>("/api/contacts/import/history");

  async function choose(f: File | undefined) {
    if (!f) return;
    if (!/\.(csv|xlsx|xls)$/i.test(f.name)) return setErr("Please choose a .csv or .xlsx file.");
    setErr(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", f);
      const p = await api<ImportPreview>("/api/contacts/import/preview", { form });
      const s = p.suggested_mapping;
      setFile(f);
      setPreview(p);
      setMapping({ phone: s.phone || "", name: s.name || "", email: s.email || "", tags: s.tags || "", opt_in: s.opt_in || "" });
      setCustom(new Set());
      setStep(1);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    if (!file || !mapping.phone) return;
    if (consent && !source.trim()) return setErr("Tell us where these customers agreed to receive messages.");
    setErr(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const m: Record<string, unknown> = { custom: [...custom] };
      for (const [k, v] of Object.entries(mapping)) if (v) m[k] = v;
      form.append("mapping", JSON.stringify(m));
      form.append("tags", tags);
      form.append("mark_opted_in", String(consent));
      form.append("consent_source", source.trim());
      form.append("update_existing", String(updateExisting));
      const r = await api<ImportResult>("/api/contacts/import", { form });
      setResult(r);
      setStep(2);
      toast("Import finished");
      history.reload(true);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setStep(0);
    setFile(null);
    setPreview(null);
    setResult(null);
    setTags("");
    setConsent(false);
    setSource("");
    setErr(null);
  }

  const mapped = new Set(Object.values(mapping).filter(Boolean));
  const phoneIdx = preview ? preview.headers.indexOf(mapping.phone) : -1;

  return (
    <>
      <PageHeader
        title="Import customers"
        sub="Upload an Excel or CSV file. We match the columns, clean up phone numbers and skip duplicates."
        back={<Link href="/contacts" className="mb-2 inline-flex items-center gap-1 text-[13px] font-semibold text-muted hover:text-ink"><ArrowLeft className="size-3.5" /> Contacts</Link>}
      />

      <ol className="mb-6 flex items-center gap-2 text-[13px] font-semibold" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2" aria-current={i === step ? "step" : undefined}>
            <span className={cx("grid size-6 place-items-center rounded-full text-[12px] tnum", i < step ? "bg-brand text-white" : i === step ? "bg-frame text-white" : "bg-sunken text-muted ring-1 ring-line")}>
              {i < step ? "✓" : i + 1}
            </span>
            <span className={cx(i === step ? "text-ink" : "text-muted", "hidden sm:inline")}>{s}</span>
            {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-line-strong sm:w-10" />}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <Card className="p-5">
          <label
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); choose(e.dataTransfer.files[0]); }}
            className={cx(
              "flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed px-6 py-14 text-center transition-colors",
              drag ? "border-brand bg-brand-50" : "border-line-strong bg-canvas hover:border-brand/60 hover:bg-brand-50/40",
            )}
          >
            <span className="grid size-14 place-items-center rounded-2xl bg-surface text-brand shadow-card ring-1 ring-line">
              {busy ? <RotateCcw className="size-6 animate-spin" /> : <FileSpreadsheet className="size-6" />}
            </span>
            <p className="mt-4 text-[16px] font-bold">{busy ? "Reading your file…" : "Drop your file here, or click to choose"}</p>
            <p className="mt-1 text-[13px] text-muted">.xlsx or .csv · First row should have column names like Name, Phone, Email</p>
            <input ref={inputRef} type="file" accept=".csv,.xlsx,.xls" className="sr-only" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} disabled={busy} />
          </label>
          {err && <ErrorBox message={err} className="mt-4" />}
        </Card>
      )}

      {step === 1 && preview && (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Card className="min-w-0 self-start overflow-hidden">
            <CardHeader title={file?.name} sub={`${num(preview.total_rows)} rows found · showing first ${preview.sample.length}`} action={<Button size="sm" variant="ghost" onClick={reset}>Choose another file</Button>} />
            <Table className="max-h-[440px]">
              <thead>
                <tr>
                  {preview.headers.map((h) => {
                    const role = (Object.entries(mapping).find(([, v]) => v === h) || [])[0];
                    return (
                      <Th key={h} className={cx(role && "text-brand", custom.has(h) && "text-info")}>
                        <span className="block normal-case tracking-normal">{h}</span>
                        <span className="text-[10px] font-semibold">{role ? `→ ${role.replace("_", "-")}` : custom.has(h) ? "→ custom" : "skip"}</span>
                      </Th>
                    );
                  })}
                  {phoneIdx >= 0 && <Th>Saved as</Th>}
                </tr>
              </thead>
              <tbody>
                {preview.sample.map((row, i) => (
                  <tr key={i}>
                    {preview.headers.map((h, j) => (
                      <Td key={h} className={cx("max-w-48 truncate text-[13px]", mapped.has(h) || custom.has(h) ? "text-ink" : "text-faint")}>{row[j]}</Td>
                    ))}
                    {phoneIdx >= 0 && (
                      <Td className="whitespace-nowrap">
                        {mapping.phone === preview.suggested_mapping.phone ? (
                          preview.sample_phones[i] ? <Mono className="text-brand-700">{phone(preview.sample_phones[i])}</Mono> : <Badge tone="red">Invalid</Badge>
                        ) : (
                          <span className="text-[12px] text-muted">checked on import</span>
                        )}
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>

          <div className="space-y-5">
            <Card className="p-5">
              <h2 className="mb-4 text-[15px] font-bold">Which column is which?</h2>
              <div className="space-y-3.5">
                {([
                  ["phone", "WhatsApp number", true],
                  ["name", "Name", false],
                  ["email", "Email", false],
                  ["tags", "Tags", false],
                  ["opt_in", "Opt-in (yes/no)", false],
                ] as const).map(([key, label, req]) => (
                  <Field key={key} label={label} required={req} className="sm:grid sm:grid-cols-[130px_1fr] sm:items-center sm:gap-3 [&>p]:sm:col-start-2">
                    {(id) => (
                      <Select id={id} value={mapping[key]} onChange={(e) => { setMapping({ ...mapping, [key]: e.target.value }); const c = new Set(custom); c.delete(e.target.value); setCustom(c); }}>
                        <option value="">{req ? "Choose column…" : "— Don't import —"}</option>
                        {preview.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                      </Select>
                    )}
                  </Field>
                ))}
              </div>
              {preview.headers.some((h) => !mapped.has(h)) && (
                <div className="mt-5 border-t border-line pt-4">
                  <p className="text-[13px] font-semibold text-ink-2">Save other columns as custom fields</p>
                  <p className="mb-2.5 text-xs text-muted">Use them in templates, e.g. city or due date.</p>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {preview.headers.filter((h) => !mapped.has(h)).map((h) => (
                      <Checkbox key={h} label={h} checked={custom.has(h)} onChange={(v) => { const c = new Set(custom); if (v) c.add(h); else c.delete(h); setCustom(c); }} />
                    ))}
                  </div>
                </div>
              )}
            </Card>

            <Card className="space-y-4 p-5">
              <Field label="Add tags to everyone in this file" hint="Comma separated, e.g. diwali-2026, walk-in">
                {(id) => <Input id={id} value={tags} onChange={(e) => setTags(e.target.value)} />}
              </Field>
              <div className={cx("rounded-lg border p-3 transition-colors", consent ? "border-brand-100 bg-brand-50/60" : "border-line bg-canvas")}>
                <Checkbox checked={consent} onChange={setConsent} label="These customers agreed to receive WhatsApp messages" description="Only tick this if they really gave permission. Sending to people who didn't can get your number blocked." />
                {consent && (
                  <Field label="Where did they agree?" required className="mt-3">
                    {(id) => <Input id={id} value={source} onChange={(e) => setSource(e.target.value)} placeholder="e.g. billing counter form, website signup" />}
                  </Field>
                )}
              </div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[13px] font-semibold">Update existing contacts</p>
                  <p className="text-xs text-muted">If a number is already saved, update its name, email and tags.</p>
                </div>
                <Switch checked={updateExisting} onChange={setUpdateExisting} label="Update existing contacts" />
              </div>
              {err && <ErrorBox message={err} />}
              <Button variant="primary" size="lg" className="w-full" onClick={runImport} loading={busy} disabled={!mapping.phone || (consent && !source.trim())} icon={<Upload className="size-4" />}>
                Import {num(preview.total_rows)} rows
              </Button>
            </Card>
          </div>
        </div>
      )}

      {step === 2 && result && (
        <Card className="p-6 animate-rise">
          <div className="flex items-start gap-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand"><CircleCheck className="size-6" /></span>
            <div>
              <h2 className="text-lg font-bold">Import finished</h2>
              <p className="text-sm text-muted">{num(result.total_rows)} rows checked from {file?.name}.</p>
            </div>
          </div>
          <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
            {[
              ["New contacts", result.imported, "text-brand"],
              ["Updated", result.updated, "text-ink"],
              ["Duplicates skipped", result.duplicates, "text-warn"],
              ["Invalid numbers", result.invalid, "text-danger"],
            ].map(([k, v, c]) => (
              <div key={k as string} className="bg-surface px-4 py-3.5">
                <dt className="text-[12.5px] font-semibold text-muted">{k}</dt>
                <dd className={cx("tnum mt-1 text-[26px] font-extrabold", c as string)}>{num(v as number)}</dd>
              </div>
            ))}
          </dl>
          {result.invalid > 0 && <Notice className="mt-4" tone="amber">Rows with missing or wrong phone numbers were skipped. Fix them in your file and import again.</Notice>}
          <div className="mt-6 flex flex-wrap gap-2">
            <LinkButton href="/contacts" variant="primary" icon={<Users className="size-4" />}>View contacts</LinkButton>
            <Button onClick={reset} icon={<Upload className="size-4" />}>Import another file</Button>
          </div>
        </Card>
      )}

      <Card className="mt-8 overflow-hidden">
        <CardHeader title="Import history" />
        {history.loading && !history.data ? (
          <LoadingBlock rows={3} />
        ) : history.error ? (
          <ErrorBox message={history.error} className="m-4" />
        ) : !history.data?.length ? (
          <EmptyState icon={<History />} title="No imports yet" className="py-8">Your past uploads will be listed here.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr><Th>File</Th><Th>When</Th><Th className="text-right">Rows</Th><Th className="text-right">New</Th><Th className="text-right">Updated</Th><Th className="text-right">Duplicates</Th><Th className="text-right">Invalid</Th></tr>
            </thead>
            <tbody className="tnum">
              {history.data.map((j) => (
                <tr key={j.id} className="hover:bg-canvas">
                  <Td className="max-w-60 truncate font-medium">{j.filename || "—"}</Td>
                  <Td className="whitespace-nowrap text-muted">{dateTime(j.created_at)}</Td>
                  <Td className="text-right">{num(j.total_rows)}</Td>
                  <Td className="text-right font-semibold text-brand">{num(j.imported)}</Td>
                  <Td className="text-right">{num(j.updated)}</Td>
                  <Td className="text-right text-muted">{num(j.duplicates)}</Td>
                  <Td className={cx("text-right", j.invalid ? "text-danger" : "text-muted")}>{num(j.invalid)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
