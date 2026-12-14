"use client";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Feature, Me } from "@/lib/types";
import { Spinner } from "./ui";

const Ctx = createContext<Me | null>(null);

export function useMe(): Me {
  const me = useContext(Ctx);
  if (!me) throw new Error("useMe outside SessionGate");
  return me;
}

/** Is this module included for the logged-in business? (Set per business by the super admin.) */
export function useFeature(key: Feature): boolean {
  return useMe().features?.[key] ?? true;
}

/** Loads /api/auth/me; redirects to /login if not logged in, or to the right home if the role doesn't match. */
export function SessionGate({ area, children }: { area: "app" | "admin"; children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const router = useRouter();
  useEffect(() => {
    api<Me>("/api/auth/me")
      .then((m) => {
        if (area === "admin" && m.role !== "super_admin") router.replace("/dashboard");
        else if (area === "app" && m.role === "super_admin") router.replace("/admin");
        else setMe(m);
      })
      .catch(() => router.replace("/login"));
  }, [area, router]);
  if (!me)
    return (
      <div className="grid min-h-screen place-items-center bg-canvas">
        <Spinner className="size-6" />
      </div>
    );
  return <Ctx.Provider value={me}>{children}</Ctx.Provider>;
}

export async function logout() {
  try {
    await api("/api/auth/logout", { method: "POST", noRedirect: true });
  } finally {
    window.location.href = "/login";
  }
}
