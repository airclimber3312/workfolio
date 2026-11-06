import { useCallback, useEffect, useState } from "react";

const preferences = {
  interviews: { initial: 25, options: [10, 25, 50, 100] },
  jobs: { initial: 20, options: [20, 50, 100] },
};
const changed = "workfolio:page-size-changed";

/** Keep page size as a local UI preference, independent of busy background workers. */
export function usePageSize(scope: keyof typeof preferences) {
  const config = preferences[scope], key = `workfolio.pagination.${scope}.perPage`;
  const read = useCallback(() => {
    try {
      const value = Number(localStorage.getItem(key));
      if (config.options.includes(value)) return value;
    } catch { /* Keep pagination usable when local storage is unavailable. */ }
    return config.initial;
  }, [key, config]);
  const [size, setSize] = useState(read);
  useEffect(() => {
    const refresh = () => setSize(read());
    const local = (event: Event) => { if ((event as CustomEvent).detail === scope) refresh(); };
    const stored = (event: StorageEvent) => { if (event.key === key || event.key === null) refresh(); };
    refresh();
    window.addEventListener(changed, local);
    window.addEventListener("storage", stored);
    return () => { window.removeEventListener(changed, local); window.removeEventListener("storage", stored); };
  }, [read, scope, key]);
  const save = useCallback((value: number) => {
    if (!config.options.includes(value)) return;
    setSize(value);
    try {
      localStorage.setItem(key, String(value));
      window.dispatchEvent(new CustomEvent(changed, { detail: scope }));
    } catch { /* The current selection still works for this session. */ }
  }, [config, key, scope]);
  return [size, save] as const;
}
