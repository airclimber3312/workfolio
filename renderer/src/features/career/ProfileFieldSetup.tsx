import { SearchInput } from "../../components/SearchInput";
import { matchesSearch } from "../../../../shared/search";
import { useState } from "react";
import { ArrowUp, ArrowDown, Trash2 } from "lucide-react";
import type { CareerProfile } from "../../../../shared/career";
import {
  defaultProfileFields,
  getProfileFields,
  profileFieldTabs,
  profileFieldTypes,
  type ProfileField,
} from "../../../../shared/careerProfileFields";
export function ProfileFieldSetup({
  profile,
  onChange,
  onPrivacyChange,
}: {
  profile: CareerProfile;
  onChange: (p: CareerProfile) => void;
  onPrivacyChange: (
    field: ProfileField,
    hidden: boolean,
    type?: ProfileField["type"],
  ) => void;
}) {
  const fields = getProfileFields(profile),
    [newKey, setNewKey] = useState(""),
    [error, setError] = useState(""),
    [tab, setTab] = useState("Contact"),
    [query, setQuery] = useState("");
  const update = (next: ProfileField[]) =>
    onChange({ ...profile, fieldDefinitions: next });
  const edit = (index: number, patch: Partial<ProfileField>) =>
    update(fields.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  const target = (index: number, delta: number) => {
    for (let i = index + delta; i >= 0 && i < fields.length; i += delta)
      if (fields[i].tab === fields[index].tab) return i;
    return -1;
  };
  const move = (index: number, delta: number) => {
    const next = [...fields],
      other = target(index, delta);
    if (other < 0) return;
    [next[index], next[other]] = [next[other], next[index]];
    update(next);
  };
  return (
    <section className="career-field-setup">
      <h3>Profile field setup</h3>
      <p>
        Built-in fields keep their labels, types and special handling. Change
        their visibility, order and sheet-sync setting here. Hiding a field keeps
        its value and sync setting. New fields can also be edited
        or removed. Order within each tab is used for the Info sheet.
      </p>
      <div className="career-field-setup-toolbar">
        <label>
          Tab
          <select
            aria-label="Show profile field definitions for tab"
            value={tab}
            onChange={(e) => setTab(e.target.value)}
          >
            <option>All tabs</option>
            {profileFieldTabs.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          Find a field
          <SearchInput
            aria-label="Find profile field definitions"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label>
          New field key
          <input
            aria-label="New profile field key"
            value={newKey}
            placeholder="workAuthorization"
            onChange={(e) => setNewKey(e.target.value)}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            const key = newKey.trim();
            if (
              !/^[a-z][a-zA-Z0-9]*$/.test(key) ||
              [
                "constructor",
                "prototype",
                "today",
                "data",
                "status",
                "reason",
                "extraFields",
                "fieldDefinitions",
              ].includes(key) ||
              fields.some((f) => f.key === key)
            ) {
              setError(
                "Use a unique camelCase key that does not belong to a built-in field.",
              );
              return;
            }
            update([
              ...fields,
              {
                key,
                label: key,
                source: "custom",
                private: false,
                hidden: false,
                tab:
                  tab === "All tabs" ? "Contact" : (tab as ProfileField["tab"]),
                type: "text",
                sync: false,
                sheetLabel: key,
                options: [],
                aliases: [],
              },
            ]);
            setNewKey("");
            setQuery("");
            setError("");
          }}
        >
          Add profile field
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="career-field-table-scroll">
        <table className="career-field-config-table">
          <thead>
            <tr>
              <th>Field</th>
              <th>Type</th>
              <th>Tab</th>
              <th>Show</th>
              <th>Sync to Info</th>
              <th>Sheet label</th>
              <th>Order</th>
            </tr>
          </thead>
          <tbody>
            {fields
              .map((f, index) => ({ f, index }))
              .filter(
                ({ f }) =>
                  (tab === "All tabs" || f.tab === tab) &&
                  matchesSearch(query, [f.label, f.key]),
              )
              .map(({ f, index }) => (
                <tr key={f.key} aria-label={"Configure " + f.key}>
                  <td>
                    {f.source === "custom" ? (
                      <input
                        aria-label={"Field label " + f.key}
                        value={f.label}
                        onChange={(e) => edit(index, { label: e.target.value })}
                      />
                    ) : (
                      <span>{f.label}</span>
                    )}
                    <small>
                      <code>{f.key}</code>
                      {f.source !== "custom" ? " / built-in" : ""}
                    </small>
                    {f.source === "custom" && (
                      <details>
                        <summary>Choices & privacy</summary>
                        <label className="native-check">
                          <input
                            type="checkbox"
                            checked={f.private}
                            disabled={f.type === "password"}
                            onChange={(e) =>
                              onPrivacyChange(f, e.target.checked)
                            }
                          />
                          Store privately
                        </label>
                        {f.type === "select" && (
                          <label>
                            Choices (one per line)
                            <textarea
                              aria-label={"Choices " + f.key}
                              rows={3}
                              value={f.options.join("\n")}
                              onChange={(e) =>
                                edit(index, {
                                  options: [
                                    ...new Set(e.target.value.split("\n")),
                                  ],
                                })
                              }
                            />
                          </label>
                        )}
                      </details>
                    )}
                  </td>
                  <td>
                    {f.source === "custom" ? (
                      <select
                        aria-label={"Field type " + f.key}
                        value={f.type}
                        onChange={(e) => {
                          const type = e.target.value as ProfileField["type"];
                          if (type === "password" && !f.private)
                            onPrivacyChange(f, true, type);
                          else edit(index, { type });
                        }}
                      >
                        {profileFieldTypes
                          .filter((t) => t !== "records")
                          .map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                      </select>
                    ) : (
                      <small>{f.type}</small>
                    )}
                  </td>
                  <td>
                    {f.source === "custom" ? (
                      <select
                        aria-label={"Field tab " + f.key}
                        value={f.tab}
                        onChange={(e) =>
                          edit(index, {
                            tab: e.target.value as ProfileField["tab"],
                          })
                        }
                      >
                        {profileFieldTabs.map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </select>
                    ) : (
                      <small>{f.tab}</small>
                    )}
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={"Show " + f.label + " in profile"}
                      checked={!f.hidden}
                      onChange={(e) => edit(index, { hidden: !e.target.checked })}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={"Sync " + f.label + " with Info sheet"}
                      checked={f.sync}
                      onChange={(e) => edit(index, { sync: e.target.checked })}
                    />
                  </td>
                  <td>
                    {f.source === "custom" ? (
                      <input
                        aria-label={"Sheet label " + f.key}
                        disabled={!f.sync}
                        value={f.sheetLabel}
                        onChange={(e) =>
                          edit(index, { sheetLabel: e.target.value })
                        }
                      />
                    ) : (
                      <small>
                        {f.sheetLabel || f.label}
                        {f.key === "ssn"
                          ? " (last 4 digits)"
                          : f.key === "dob"
                            ? " (birthday format)"
                            : ""}
                      </small>
                    )}
                  </td>
                  <td>
                    <div className="career-field-order">
                      <button
                        type="button"
                        aria-label={"Move " + f.key + " up"}
                        title="Move up"
                        disabled={target(index, -1) < 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp size={14} />
                      </button>
                      <button
                        type="button"
                        aria-label={"Move " + f.key + " down"}
                        title="Move down"
                        disabled={target(index, 1) < 0}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown size={14} />
                      </button>
                      {f.source === "custom" && (
                        <button
                          type="button"
                          aria-label={"Remove field " + f.key}
                          title="Remove field"
                          onClick={() =>
                            update(fields.filter((_, i) => i !== index))
                          }
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
