/** Tiny typed fetch wrapper. Auth is an httpOnly cookie; requests go through the Next rewrite (/api -> backend). */

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type ValidationItem = { loc?: (string | number)[]; msg?: string };

function readableDetail(detail: unknown, fallback: string): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return (
      (detail as ValidationItem[])
        .map((d) => {
          const field = (d.loc || []).filter((p) => p !== "body" && typeof p === "string").join(" ");
          const msg = (d.msg || "Invalid value").replace(/^Value error, /, "");
          return field ? `${field.replace(/_/g, " ")}: ${msg}` : msg;
        })
        .join(". ") || fallback
    );
  }
  return fallback;
}

type Opts = { method?: string; body?: unknown; form?: FormData; signal?: AbortSignal; noRedirect?: boolean };

export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  const init: RequestInit = { method: opts.method || (opts.body || opts.form ? "POST" : "GET"), credentials: "include", signal: opts.signal };
  if (opts.form) init.body = opts.form;
  else if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body);
    init.headers = { "Content-Type": "application/json" };
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("Can't reach the server. Check your internet connection and try again.", 0);
  }
  if (res.status === 401 && !opts.noRedirect && typeof window !== "undefined" && window.location.pathname !== "/login") {
    window.location.href = "/login";
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const fallback = res.status >= 500 ? "Something went wrong on our side. Please try again." : `Request failed (${res.status})`;
    const detail = data && typeof data === "object" ? (data as { detail?: unknown }).detail : undefined;
    throw new ApiError(readableDetail(detail, fallback), res.status);
  }
  return data as T;
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : "Something went wrong";
}

export function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}
