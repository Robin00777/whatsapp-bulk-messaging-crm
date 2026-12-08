"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errMsg } from "./api";

/** Load JSON from an API path; optional polling. `path=null` disables loading. */
export function useApi<T>(path: string | null, opts: { poll?: number } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(!!path);
  const pathRef = useRef(path);
  pathRef.current = path;

  const load = useCallback(async (quiet = false) => {
    const p = pathRef.current;
    if (!p) return;
    if (!quiet) setLoading(true);
    try {
      const d = await api<T>(p);
      if (pathRef.current === p) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (pathRef.current === p && !quiet) setError(errMsg(e));
    } finally {
      if (pathRef.current === p) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!path) {
      setLoading(false);
      return;
    }
    load();
  }, [path, load]);

  useEffect(() => {
    if (!path || !opts.poll) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") load(true);
    }, opts.poll);
    return () => clearInterval(id);
  }, [path, opts.poll, load]);

  return { data, setData, error, loading, reload: load };
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}
