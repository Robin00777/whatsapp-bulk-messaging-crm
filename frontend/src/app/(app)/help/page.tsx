import { Clock, CreditCard, FileCheck, Plug, ShieldCheck, Sparkles, Upload } from "lucide-react";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { Bubble } from "@/components/wa";

const sections = [
  {
    icon: <Plug />, title: "1. Connect your WhatsApp number",
    body: <>Go to <Link href="/settings" className="font-semibold text-brand hover:underline">Settings</Link> and paste your Phone Number ID, WhatsApp Business Account ID and permanent access token from Meta. Your number must be registered on the WhatsApp Business Platform (Cloud API). It can&apos;t be used in the normal WhatsApp app at the same time.</>,
  },
  {
    icon: <Upload />, title: "2. Import your customers",
    body: <>On <Link href="/contacts/import" className="font-semibold text-brand hover:underline">Import</Link>, upload an Excel (.xlsx) or CSV file with a phone column. Numbers without a country code get +91 added. Duplicates are skipped automatically.</>,
  },
  {
    icon: <FileCheck />, title: "3. Templates need Meta approval",
    body: <>To message a customer first, you must use a template approved by Meta. Create one on <Link href="/templates" className="font-semibold text-brand hover:underline">Templates</Link>. Approval usually takes minutes, sometimes up to 24 hours. Press <b>Sync</b> to see the latest status. Keep them clear and honest — spammy templates get rejected.</>,
  },
  {
    icon: <ShieldCheck />, title: "4. Only message people who agreed",
    body: <>Marketing templates only go to customers marked <b>opted in</b>. Note where they agreed (shop form, website, etc.). Customers who reply <b>STOP</b> are opted out automatically. Messaging people who didn&apos;t agree leads to blocks and can lower your number&apos;s quality or get it banned.</>,
  },
  {
    icon: <Clock />, title: "5. The 24-hour reply window",
    body: <>When a customer messages you, you can reply with normal text for 24 hours. After that, you can only send a template until they message again. The inbox shows whether the chat is open.</>,
  },
  {
    icon: <CreditCard />, title: "6. Who pays for messages",
    body: <>Meta charges your own card for WhatsApp messages. Add the card on Meta, then see your spend and set a monthly budget on Billing.</>,
  },
  {
    icon: <Sparkles />, title: "7. The AI chatbot",
    body: <>If it is in your plan, the bot answers customers from your website and notes. It hands the chat to your team when it doesn&apos;t know, and stays quiet after you reply. Use <b>Try it</b> on the AI Chatbot page before turning it on.</>,
  },
];

export default function HelpPage() {
  return (
    <>
      <PageHeader title="Help" sub="Everything you need to know in five minutes." />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="divide-y divide-line">
          {sections.map((s) => (
            <section key={s.title} className="flex gap-4 px-5 py-5">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand [&>svg]:size-[18px]">{s.icon}</span>
              <div>
                <h2 className="text-[15px] font-bold">{s.title}</h2>
                <p className="mt-1 text-sm leading-relaxed text-ink-2">{s.body}</p>
              </div>
            </section>
          ))}
        </Card>
        <div className="space-y-4 self-start">
          <div className="chat-wall space-y-2 rounded-xl border border-line p-4">
            <Bubble dir="out" time="9:00 am" status="read" label="Campaign">Hi Anil, your next class starts Monday at 7pm.</Bubble>
            <Bubble dir="in" time="9:12 am">Thanks! Can I pay by UPI?</Bubble>
            <Bubble dir="out" time="9:13 am" status="delivered">Yes, the UPI ID is on your receipt.</Bubble>
          </div>
          <Card as="div" className="p-4 text-[13px] text-ink-2">
            <p className="mb-2 font-bold text-ink">What the ticks mean</p>
            <ul className="space-y-1.5">
              <li><b>Clock</b> – waiting to send</li>
              <li><b>One grey tick</b> – sent to WhatsApp</li>
              <li><b>Two grey ticks</b> – delivered to the phone</li>
              <li><b className="text-info">Two blue ticks</b> – read</li>
              <li><b className="text-danger">Red !</b> – failed (hover to see why)</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
