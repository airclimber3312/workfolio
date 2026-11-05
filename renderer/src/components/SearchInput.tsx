import { forwardRef, useRef, type InputHTMLAttributes } from "react";
import { X } from "lucide-react";
import "./searchInput.css";

/** Drop-in input that sends the usual change event when its clear button is pressed. */
export const SearchInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function SearchInput(props, ref) {
  const input = useRef<HTMLInputElement | null>(null);
  return <span className="clearable-search">
    <input {...props} type={props.type || "search"} ref={node => {
      input.current = node;
      if (typeof ref === "function") ref(node); else if (ref) ref.current = node;
    }}/>
    {!!String(props.value ?? "").length && <button type="button" className="search-clear" aria-label={`Clear ${String(props["aria-label"] || "search").replace(/^[Ss]earch\s*/, "")}`} title="Clear search" disabled={props.disabled || props.readOnly} onMouseDown={event => event.preventDefault()} onClick={event => {
      event.preventDefault();
      const node = input.current;
      if (!node) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, "");
      node.dispatchEvent(new Event("input", { bubbles: true }));
      node.focus();
    }}><X size={13}/></button>}
  </span>;
});
