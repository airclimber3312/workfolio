import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { commonProfileTimezones, otherProfileTimezones } from "../../../../shared/careerTimezones";

export function CallTimezoneOptions({ exclude = [] }: { exclude?: string[] }) {
  return <>
    <optgroup label="Common timezones">{commonProfileTimezones.filter(([id]) => !exclude.includes(id)).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</optgroup>
    <optgroup label="All timezones">{otherProfileTimezones.filter(id => !exclude.includes(id)).map(id => <option key={id} value={id}>{id.replaceAll("_", " ")}</option>)}</optgroup>
  </>;
}

export function CallDialog({ title, subtitle, children, onClose, busy = false, wide = false, actions }: {
  title: string; subtitle?: string; children: ReactNode; onClose: () => void; busy?: boolean; wide?: boolean; actions?: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose), busyRef = useRef(busy);
  closeRef.current = onClose; busyRef.current = busy;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      const dialogs = document.querySelectorAll(".call-dialog");
      if (dialogs[dialogs.length - 1] !== panel.current) return;
      if (event.key === "Escape" && !busyRef.current) { event.preventDefault(); closeRef.current(); }
      if (event.key !== "Tab") return;
      const elements = [...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]') || [])].filter(el => el.getClientRects().length);
      const first = elements[0], last = elements.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", keydown);
    return () => { document.removeEventListener("keydown", keydown); previous?.focus(); };
  }, []);
  return createPortal(<div className="modal-backdrop call-dialog-backdrop">
    <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`call-dialog ${wide ? "call-dialog-wide" : ""}`}>
      <header className="call-dialog-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{actions}<button type="button" className="call-icon-button" aria-label="Close dialog" onClick={onClose} disabled={busy}><X size={18}/></button></header>
      {children}
    </div>
  </div>, document.body);
}
