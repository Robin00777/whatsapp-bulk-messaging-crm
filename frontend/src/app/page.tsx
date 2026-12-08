"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import type { Me } from "@/lib/types";

export default function Home() {
  const router = useRouter();
  useEffect(() => {
    api<Me>("/api/auth/me", { noRedirect: true })
      .then((m) => router.replace(m.role === "super_admin" ? "/admin" : "/dashboard"))
      .catch(() => router.replace("/login"));
  }, [router]);
  return (
    <div className="grid min-h-screen place-items-center">
      <Spinner className="size-6" />
    </div>
  );
}
