import type { SelectHTMLAttributes } from "react";

const typeColors: Record<string, string> = {
  ".net": "#b9d8f3",
  frontend: "#c3dfef",
  golang: "#ead6a0",
  java: "#b8dff0",
  mobile: "#f6dfa2",
  "node.js": "#dccaf0",
  php: "#d6d6d4",
  python: "#f4b4b4",
  ruby: "#ead0f1",
  "not valid": "#e2e8f0",
  react: "#f9cccc",
  angular: "#ffd2b4",
  data: "#d9ecb9",
  ai: "#c2dbe2",
  vue: "#b9e3cd",
  devops: "#f3baa8",
};
const statusColors: Record<string, string> = {
  applied: "#c4e8bc",
  "not applied": "#e2e8f0",
  invalid: "#ffe4a4",
  "limit reached for application": "#e6c9f2",
  expired: "#e2e8f0",
  "application was flagged spam": "#f4b4b4",
  "indeed violation": "#f4b4b4",
  "already applied": "#c4e8bc",
  "site maintenance": "#ffe4a4",
  "need 2 refs": "#bfdff0",
  "need video recording": "#bfdff0",
  saved: "#bfdff0",
  preparing: "#ffe4a4",
  ready: "#c4e8bc",
  interview: "#dccaf0",
  offer: "#c4e8bc",
  rejected: "#f4b4b4",
  withdrawn: "#e2e8f0",
};
const palette = [
  "#b9d8f3",
  "#dccaf0",
  "#d9ecb9",
  "#f6dfa2",
  "#f9cccc",
  "#b9e3cd",
];
export function choiceColor(kind: "stack" | "status", value: string) {
  const key = value.trim().toLowerCase();
  if (!key) return "#e2e8f0";
  const known = (kind === "stack" ? typeColors : statusColors)[key];
  if (known) return known;
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}
export function CareerChoiceSelect({
  kind,
  value,
  choices,
  placeholder,
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "children" | "value"> & {
  kind: "stack" | "status";
  value: string;
  choices: readonly string[];
  placeholder: string;
}) {
  return (
    <select
      {...props}
      value={value}
      className={"career-tag career-choice-select " + (props.className || "")}
      style={{
        ...props.style,
        backgroundColor: choiceColor(kind, value),
        color: "#172033",
        borderColor: "#64748b",
      }}
    >
      <option value="" style={{ backgroundColor: "#e2e8f0", color: "#172033" }}>
        {placeholder}
      </option>
      {[...new Set([value, ...choices])].filter(Boolean).map((item) => (
        <option
          key={item}
          value={item}
          style={{ backgroundColor: choiceColor(kind, item), color: "#172033" }}
        >
          {item}
        </option>
      ))}
    </select>
  );
}
