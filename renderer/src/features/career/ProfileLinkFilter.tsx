import { SearchInput } from "../../components/SearchInput";
import { useEffect, useRef, useState } from "react";
import type { CareerProfile } from "../../../../shared/career";
import { matchesSearch } from "../../../../shared/search";

export function ProfileLinkFilter({
  profiles,
  value,
  onChange,
}: {
  profiles: CareerProfile[];
  value: string[] | null;
  onChange: (ids: string[] | null) => void;
}) {
  const [query, setQuery] = useState("");
  const container = useRef<HTMLDetailsElement>(null);
  const ids = profiles.map((profile) => profile.id);
  const selected =
    value === null ? ids : ids.filter((id) => value.includes(id));
  const label = (profile: CareerProfile) =>
    profile.label || profile.preferredName || profile.name;
  const all = ids.length > 0 && selected.length === ids.length;
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (
        container.current &&
        !container.current.contains(event.target as Node)
      )
        container.current.open = false;
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  return (
    <details
      data-accordion-independent
      ref={container}
      className="career-profile-link-filter"
      onKeyDown={(event) => {
        if (event.key === "Escape" && container.current) {
          container.current.open = false;
          container.current.querySelector("summary")?.focus();
        }
      }}
    >
      <summary aria-label="Filter links by profile">
        Profiles:{" "}
        {all
          ? "All included"
          : selected.length === 1
            ? label(profiles.find((p) => p.id === selected[0])!)
            : `${selected.length} of ${ids.length}`}
      </summary>
      <div
        className="career-profile-link-menu"
        role="group"
        aria-label="Profiles shown in Links"
      >
        <SearchInput
          type="search"
          aria-label="Search link profiles"
          placeholder="Find profiles"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <label className="native-check">
          <input
            type="checkbox"
            checked={all}
            ref={(input) => {
              if (input) input.indeterminate = selected.length > 0 && !all;
            }}
            onChange={(event) => onChange(event.target.checked ? null : [])}
          />
          All included profiles
        </label>
        <div className="career-profile-link-options">
          {profiles
            .filter((profile) =>
              matchesSearch(query, [label(profile), profile.name]),
            )
            .map((profile) => (
              <label className="native-check" key={profile.id}>
                <input
                  type="checkbox"
                  aria-label={"Show links for " + label(profile)}
                  checked={selected.includes(profile.id)}
                  onChange={(event) => {
                    const next = event.target.checked
                      ? [...selected, profile.id]
                      : selected.filter((id) => id !== profile.id);
                    onChange(next.length === ids.length ? null : next);
                  }}
                />
                {label(profile)}
              </label>
            ))}
        </div>
        <small>
          Filters searching and displayed links only. Actions use Profiles
          included in batch actions and any explicitly checked jobs.
        </small>
      </div>
    </details>
  );
}
