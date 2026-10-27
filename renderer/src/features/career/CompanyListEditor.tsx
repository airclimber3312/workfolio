import { useId, useState } from "react";
import { Plus, X } from "lucide-react";
import { uniqueCompanies } from "../../../../shared/careerCompanies";

export function CompanyListEditor({
  label,
  name,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const companies = (text: string) => {
    return uniqueCompanies(text.split(/\r?\n/)).sort((a, b) =>
      a.localeCompare(b, "en", { sensitivity: "base", numeric: true }),
    );
  };
  const items = companies(value);
  const matches = items
    .map((company, index) => ({ company, index }))
    .filter(({ company }) =>
      company.toLowerCase().includes(query.trim().toLowerCase()),
    );
  const add = (text = draft) => {
    if (!text.trim()) return;
    const next = companies(value + "\n" + text).join("\n");
    if (next !== value) onChange(next);
    setDraft("");
  };
  return (
    <section className="career-company-list" aria-label={name + " list"}>
      <div className="career-company-list-heading">
        <label htmlFor={id}>{label}</label>
        <span>
          {query.trim() ? `${matches.length} of ${items.length}` : items.length}
        </span>
      </div>
      <input
        type="search"
        aria-label={"Search " + name}
        placeholder="Search companies..."
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="career-company-add">
        <input
          id={id}
          aria-label={name}
          placeholder="Company name"
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (text.includes("\n")) {
              e.preventDefault();
              add(text);
            }
          }}
        />
        <button
          type="button"
          disabled={disabled || !draft.trim()}
          aria-label={"Add to " + name}
          onClick={() => add()}
        >
          <Plus size={16} aria-hidden="true" /> Add
        </button>
      </div>
      <ul aria-label={name + " entries"}>
        {matches.map(({ company, index }) => (
          <li key={company + ":" + index}>
            <span>{company}</span>
            <button
              type="button"
              disabled={disabled}
              aria-label={"Remove " + company + " from " + name}
              title={"Remove " + company}
              onClick={() =>
                onChange(
                  items.filter((_, position) => position !== index).join("\n"),
                )
              }
            >
              <X size={16} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {!items.length && <p className="muted">No companies added.</p>}
      {!!items.length && !matches.length && (
        <p className="muted" role="status">
          No matching companies.
        </p>
      )}
      <small>
        Press Enter or Add. Companies stay sorted A–Z. You can also paste
        multiple lines.
      </small>
    </section>
  );
}
