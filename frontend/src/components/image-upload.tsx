"use client";
import { ImagePlus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { api, errMsg } from "@/lib/api";
import { Button, ErrorBox, Spinner, cx } from "./ui";

export type UploadedImage = { ref: string; url: string };

const MAX_SIDE = 1600;

/** Big phone photos and WebP files become a JPG that WhatsApp accepts. Small JPG/PNG files are sent as they are. */
async function prepare(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("This file can't be opened as an image. Use a JPG or PNG.");
  });
  const ok = /^image\/(jpeg|png)$/.test(file.type) && file.size < 1_000_000 && Math.max(bitmap.width, bitmap.height) <= MAX_SIDE;
  if (ok) return file;
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff"; // JPG has no transparency
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.88));
  if (!blob) throw new Error("This image could not be prepared. Try another one.");
  return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
}

export function ImageUpload({ value, onChange }: { value: UploadedImage | null; onChange: (v: UploadedImage | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function take(file?: File) {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      const form = new FormData();
      form.append("file", await prepare(file));
      onChange(await api<UploadedImage>("/api/media", { form }));
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="space-y-2">
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Choose an image" tabIndex={-1} onChange={(e) => take(e.target.files?.[0])} />
      {value ? (
        <div className="flex items-center gap-3 rounded-lg border border-line p-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value.url} alt="Selected header" className="h-16 w-28 rounded-md bg-sunken object-cover" />
          <Button size="sm" loading={busy} onClick={() => input.current?.click()}>Change image</Button>
          <Button size="sm" variant="ghost" aria-label="Remove image" icon={<Trash2 className="size-4" />} onClick={() => onChange(null)} />
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]); }}
          className={cx("flex w-full flex-col items-center gap-1 rounded-lg border border-dashed px-4 py-6 text-center transition-colors", over ? "border-brand bg-brand-50" : "border-line-strong hover:bg-canvas")}
        >
          {busy ? <Spinner /> : <ImagePlus className="size-5 text-brand" />}
          <span className="text-sm font-semibold">{busy ? "Uploading…" : "Choose an image or drop it here"}</span>
          <span className="text-xs text-muted">JPG, PNG or WebP. A wide image (about 1200 × 630) looks best.</span>
        </button>
      )}
      {err && <ErrorBox message={err} />}
    </div>
  );
}
