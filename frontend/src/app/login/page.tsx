"use client";
import { Eye, EyeOff, LockKeyhole } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BrandMark } from "@/components/shell";
import { Button, ErrorBox, Field, Input } from "@/components/ui";
import { Bubble, WaText } from "@/components/wa";
import { api, errMsg } from "@/lib/api";
import type { Me } from "@/lib/types";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Me>("/api/auth/me", { noRedirect: true })
      .then((m) => router.replace(m.role === "super_admin" ? "/admin" : "/dashboard"))
      .catch(() => {});
  }, [router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await api<Me>("/api/auth/login", { body: { email: email.trim(), password }, noRedirect: true });
      router.replace(me.role === "super_admin" ? "/admin" : "/dashboard");
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-frame lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="flex items-center gap-3">
          <BrandMark className="size-10" />
          <p className="text-lg font-bold text-white">WhatsApp Business Console</p>
        </div>
        <div className="relative mx-auto w-full max-w-md">
          <div className="chat-wall space-y-2.5 rounded-2xl p-5 opacity-95 shadow-pop ring-1 ring-white/10">
            <Bubble dir="out" time="10:02 am" status="read" label="Campaign">
              <WaText text="Hi Priya, Diwali offer at Sharma Sweets: *20% off* on all gift boxes till Sunday." />
            </Bubble>
            <Bubble dir="in" time="10:05 am">Do you deliver to Andheri?</Bubble>
            <Bubble dir="out" time="10:06 am" status="delivered">Yes! Free delivery above ₹999.</Bubble>
          </div>
          <p className="mt-8 text-[26px] leading-snug font-bold tracking-tight text-white">
            Send offers to all your customers.
            <br />
            <span className="text-emerald-300">Reply to them in one inbox.</span>
          </p>
        </div>
        <p className="text-[13px] text-frame-text/60">Only messages approved by Meta are sent. Customers can reply STOP any time.</p>
      </aside>

      <main className="flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-sm animate-rise">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <BrandMark className="size-10" />
            <p className="text-lg font-bold">WhatsApp Business Console</p>
          </div>
          <h1 className="text-[28px] font-extrabold tracking-tight">Log in</h1>
          <p className="mt-1 text-sm text-muted">Use the email and password your account manager gave you.</p>
          <form onSubmit={submit} className="mt-8 space-y-4">
            <Field label="Email">{(id) => <Input id={id} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@business.com" className="h-11" />}</Field>
            <Field label="Password">
              {(id) => (
                <div className="relative">
                  <Input id={id} type={show ? "text" : "password"} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="h-11 pr-10" />
                  <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1.5 text-muted hover:text-ink">
                    {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              )}
            </Field>
            {error && <ErrorBox message={error} />}
            <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full" icon={<LockKeyhole className="size-4" />}>
              Log in
            </Button>
          </form>
          <p className="mt-6 text-[13px] text-muted">Forgot your password? Ask your business owner or support to reset it.</p>
        </div>
      </main>
    </div>
  );
}
