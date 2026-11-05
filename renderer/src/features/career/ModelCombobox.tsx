import { SearchInput } from "../../components/SearchInput";
import { matchesSearch } from "../../../../shared/search";
import { useEffect, useId, useState } from "react";

/** Typing filters the catalog; only choosing a listed model changes the value. */
export function ModelCombobox({
  value,
  models,
  onChange,
  label,
  placeholder = "Shared default from Settings",
}: {
  value: string;
  models: string[];
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
}) {
  const id = useId();
  const [query, setQuery] = useState(value),
    [open, setOpen] = useState(false),
    [active, setActive] = useState(0);
  useEffect(() => {
    setQuery(value);
  }, [value]);
  const catalog = [...new Set([value, ...models])].filter(Boolean);
  const options = [
    ...(!query ? [""] : []),
    ...catalog.filter((m) => matchesSearch(query, [m])),
  ];
  const choose = (model: string) => {
    onChange(model);
    setQuery(model);
    setOpen(false);
  };
  return (
    <div className="career-model-combobox">
      <SearchInput
        aria-label={label}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={id}
        aria-activedescendant={
          open && options.length ? id + "-" + active : undefined
        }
        value={query}
        placeholder={placeholder}
        onFocus={() => {
          setQuery("");
          setActive(0);
          setOpen(true);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onBlur={() => {
          const exact = catalog.find(
            (m) => m.toLowerCase() === query.toLowerCase(),
          );
          if (exact) onChange(exact);
          setQuery(exact || value);
          setOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            setActive((i) =>
              Math.max(
                0,
                Math.min(
                  options.length - 1,
                  i + (e.key === "ArrowDown" ? 1 : -1),
                ),
              ),
            );
          }
          if (e.key === "Enter" && open && options.length) {
            e.preventDefault();
            choose(options[Math.min(active, options.length - 1)]);
          }
          if (e.key === "Escape") {
            setQuery(value);
            setOpen(false);
          }
        }}
      />
      {open && (
        <div
          id={id}
          role="listbox"
          aria-label={label + " options"}
          className="career-model-options"
        >
          {options.map((model, index) => (
            <div
              key={model}
              id={id + "-" + index}
              role="option"
              aria-selected={index === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(model)}
            >
              {model || placeholder}
            </div>
          ))}
          {!options.length && (
            <small>
              No matching model. Load Poe text models or try another search.
            </small>
          )}
        </div>
      )}
    </div>
  );
}
