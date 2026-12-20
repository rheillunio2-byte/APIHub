import { useEffect, useState } from "react";
/** useState persisted in localStorage. Storage may be blocked or full (private mode, quotas): never throw. */
export function useLocalState<T>(key: string, initial: T): [T, (value: T) => void] {
  const [state, setState] = useState<T>(() => {
    try { const saved = localStorage.getItem(key); return saved ? JSON.parse(saved) as T : initial; } catch { return initial; }
  });
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* storage unavailable: keep working in memory */ } }, [key, state]);
  return [state, setState];
}
