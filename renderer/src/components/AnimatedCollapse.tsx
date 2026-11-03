import type { ReactNode } from "react";

/** Keep editable content mounted while controlled panels animate open and closed. */
export function AnimatedCollapse({ open, id, children }: { open: boolean; id: string; children: ReactNode }) {
  return <div id={id} className="animated-collapse" data-open={open} data-accordion-scope aria-hidden={!open} inert={!open}>
    {children}
  </div>;
}
