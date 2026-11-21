import { SearchInput } from "../../components/SearchInput";
import { matchesSearch } from "../../../../shared/search";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Download, Plus, Trash2, Upload, X } from "lucide-react";
import { uniqueCompanies } from "../../../../shared/careerCompanies";

export function CompanyListEditor({
  label,
  name,
  value,
  onChange,
  disabled = false,
  allowClearAll = false,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  allowClearAll?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [importError, setImportError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const current = useRef({ value, onChange, disabled });
  current.current = { value, onChange, disabled };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const locked = disabled || importing;
  const companies = (text: string) => {
    return uniqueCompanies(text.split(/\r\n?|\n/)).sort((a, b) =>
      a.localeCompare(b, "en", { sensitivity: "base", numeric: true }),
    );
  };
  const items = useMemo(() => companies(value), [value]);
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [query, value]);
  const matches = items
    .map((company, index) => ({ company, index }))
    .filter(({ company }) =>
      matchesSearch(query, [company]),
    );
  const add = (text = draft) => {
    if (!text.trim()) return;
    const next = companies(value + "\n" + text).join("\n");
    if (next !== value) onChange(next);
    setDraft("");
  };
  const exportFile = () => {
    const url = URL.createObjectURL(
      new Blob(["\ufeff" + items.join("\r\n") + "\r\n"], { type: "text/plain;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") + ".txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const importFile = async (file: File) => {
    if (current.current.disabled || importing) return;
    setImporting(true);
    setImportMessage("");
    setImportError("");
    try {
      if (!/\.txt$/i.test(file.name))
        throw new Error("Choose a TXT file with one company name per line.");
      if (file.size > 5 * 1024 * 1024)
        throw new Error("Choose a TXT file under 5 MB.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const encoding =
        bytes[0] === 255 && bytes[1] === 254
          ? "utf-16le"
          : bytes[0] === 254 && bytes[1] === 255
            ? "utf-16be"
            : "utf-8";
      let text: string;
      try {
        text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      } catch {
        throw new Error(
          "Could not read this TXT file. Save it as UTF-8 or UTF-16 and try again.",
        );
      }
      if (text.includes("\0"))
        throw new Error("Choose a plain-text list of company names.");
      const imported = companies(text);
      if (imported.some((company) => company.length > 500))
        throw new Error("Each company name must be 500 characters or fewer.");
      if (!mounted.current || current.current.disabled) return;
      const existing = companies(current.current.value);
      const combined = companies([...existing, ...imported].join("\n"));
      if (combined.length > 5000)
        throw new Error("A blacklist can contain up to 5,000 companies.");
      const next = combined.join("\n");
      if (imported.length && next !== current.current.value)
        current.current.onChange(next);
      setQuery("");
      setImportMessage(
        imported.length
          ? `${combined.length - existing.length} new companies imported from ${file.name}.`
          : `No company names found in ${file.name}.`,
      );
    } catch (error) {
      if (mounted.current) setImportError((error as Error).message);
    } finally {
      if (mounted.current) setImporting(false);
    }
  };
  return (
    <section className="career-company-list" aria-label={name + " list"}>
      <div className="career-company-list-heading">
        <label htmlFor={id}>{label}</label>
        <div className="career-company-list-actions">
          <span>
            {query.trim() ? `${matches.length} of ${items.length}` : items.length}
          </span>
          {allowClearAll && <button
            type="button"
            title="Clear all companies from this list. Save to apply."
            disabled={locked || !items.length}
            onClick={() => {
              onChange("");
              setQuery("");
              setImportMessage("");
              setImportError("");
            }}
          >
            <Trash2 size={14} aria-hidden="true" /> Clear all
          </button>}
        </div>
      </div>
      <SearchInput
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
          disabled={locked}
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
          disabled={locked || !draft.trim()}
          aria-label={"Add to " + name}
          onClick={() => add()}
        >
          <Plus size={16} aria-hidden="true" /> Add
        </button>
        <button
          type="button"
          className="career-company-import"
          disabled={locked}
          aria-label={"Import into " + name}
          onClick={() => fileInput.current?.click()}
        >
          <Upload size={16} aria-hidden="true" />{" "}
          {importing ? "Importing..." : "Import"}
        </button>
        <button
          type="button"
          className="career-company-import"
          disabled={importing || !items.length}
          aria-label={"Export " + name}
          onClick={exportFile}
        >
          <Download size={16} aria-hidden="true" /> Export
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept=".txt,text/plain"
        aria-label={"TXT file for " + name}
        hidden
        disabled={locked}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void importFile(file);
        }}
      />

      {importError && <p role="alert">{importError}</p>}
      {importMessage && (
        <p className="muted" role="status">
          {importMessage}
        </p>
      )}
      <ul aria-label={name + " entries"}>
        {matches
          .slice(page * 100, (page + 1) * 100)
          .map(({ company, index }) => (
            <li key={company + ":" + index}>
              <span>{company}</span>
              <button
                type="button"
                disabled={locked}
                aria-label={"Remove " + company + " from " + name}
                title={"Remove " + company}
                onClick={() =>
                  onChange(
                    items
                      .filter((_, position) => position !== index)
                      .join("\n"),
                  )
                }
              >
                <X size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
      </ul>
      {matches.length > 100 && (
        <div className="button-row">
          <button
            type="button"
            disabled={!page}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous companies
          </button>
          <span>
            Page {page + 1} of {Math.ceil(matches.length / 100)}
          </span>
          <button
            type="button"
            disabled={(page + 1) * 100 >= matches.length}
            onClick={() => setPage((p) => p + 1)}
          >
            Next companies
          </button>
        </div>
      )}
      {!items.length && <p className="muted">No companies added.</p>}
      {!!items.length && !matches.length && (
        <p className="muted" role="status">
          No matching companies.
        </p>
      )}
      <small>
        Press Enter or Add. Companies stay sorted A to Z. You can also paste
        multiple lines, or import a TXT file with one company per line. Save
        changes afterward to sync with Google Sheets.
      </small>
    </section>
  );
}
