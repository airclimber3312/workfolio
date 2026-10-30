import { RefreshCw } from "lucide-react";
import {
  commonProfileTimezones,
  otherProfileTimezones,
} from "../../../../shared/careerTimezones";
import type { CareerProfile, PrivateProfile } from "../../../../shared/career";
import {
  birthdayDateInput,
  birthdayForSheet,
  ssnLastFour,
} from "../../../../shared/careerIdentity";
import {
  getProfileFields,
  profileFieldValue,
  setProfileField,
  type ProfileField,
} from "../../../../shared/careerProfileFields";
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const countries = Array.from({ length: 676 }, (_, i) =>
  String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
)
  .filter((c) => c !== "ZZ" && regionNames.of(c) !== c)
  .sort((a, b) =>
    String(regionNames.of(a)).localeCompare(String(regionNames.of(b))),
  );
export function DynamicProfileFields({
  profile,
  secret,
  tab,
  reveal,
  onChange,
  onPassword,
}: {
  profile: CareerProfile;
  secret: PrivateProfile;
  tab: string;
  reveal: boolean;
  onChange: (p: CareerProfile, s: PrivateProfile) => void;
  onPassword: () => void;
}) {
  const change = (f: ProfileField, value: unknown) => {
    const next = setProfileField(profile, secret, f, value);
    onChange(next.profile, next.secret);
  };
  return (
    <div className="native-info-grid">
      {getProfileFields(profile)
        .filter((f) => f.tab === tab && !f.hidden)
        .map((f) => {
          const value = profileFieldValue(profile, secret, f),
            privateValue = f.private || f.source === "private";
          if (f.type === "records") {
            const rows = Array.isArray(value)
              ? (value as Record<string, string>[])
              : [];
            return (
              <section className="career-employment" key={f.key}>
                <h3>{f.label}</h3>
                {rows.map((row, index) => (
                  <fieldset key={row.id || index}>
                    <legend>
                      {f.label} {index + 1}
                    </legend>
                    {f.options.map((key) => (
                      <label key={key}>
                        {key}
                        <textarea
                          rows={key === "details" ? 4 : 1}
                          value={row[key] || ""}
                          onChange={(e) =>
                            change(
                              f,
                              rows.map((r, i) =>
                                i === index
                                  ? { ...r, [key]: e.target.value }
                                  : r,
                              ),
                            )
                          }
                        />
                      </label>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        change(
                          f,
                          rows.filter((_, i) => i !== index),
                        )
                      }
                    >
                      Remove experience
                    </button>
                  </fieldset>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    change(f, [
                      ...rows,
                      Object.fromEntries([
                        ["id", crypto.randomUUID()],
                        ...f.options.map((k) => [k, ""]),
                      ]),
                    ])
                  }
                >
                  Add employment / project
                </button>
              </section>
            );
          }
          const text = Array.isArray(value)
            ? value.join("\n")
            : String(value ?? "");
          const selectedOptions =
            f.type === "country"
              ? countries
              : [...new Set([text, ...f.options])];
          if (f.key === "applicationPassword")
            return (
              <div className="career-password-field" key={f.key}>
                <label htmlFor={"application-password-" + profile.id}>
                  {f.label}
                </label>
                <div className="career-password-control">
                  <input
                    id={"application-password-" + profile.id}
                    type={reveal ? "text" : "password"}
                    autoComplete="off"
                    value={text}
                    onChange={(e) => change(f, e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label="Regenerate application password"
                    title="Generate a strong random application password"
                    onClick={onPassword}
                  >
                    <RefreshCw size={18} />
                  </button>
                </div>
                <small>
                  Generate 24 random characters with uppercase, lowercase,
                  numbers and symbols. Save profile to apply.
                </small>
              </div>
            );
          if (f.key === "dob")
            return (
              <div className="career-birthday-field" key={f.key}>
                <label htmlFor={"profile-birthday-" + profile.id}>
                  {f.label}
                </label>
                <div className="career-birthday-control">
                  <input
                    id={"profile-birthday-" + profile.id}
                    aria-label={f.label}
                    type="date"
                    value={birthdayDateInput(text)}
                    onChange={(e) => change(f, e.target.value)}
                  />
                  <label className="native-check">
                    <input
                      type="checkbox"
                      aria-label="Sync birthday as MM/DD only"
                      checked={profile.birthdaySyncFormat === "month-day"}
                      onChange={(e) =>
                        onChange(
                          {
                            ...profile,
                            birthdaySyncFormat: e.target.checked
                              ? "month-day"
                              : "full",
                          },
                          secret,
                        )
                      }
                    />
                    MM/DD only
                  </label>
                </div>
                <small>
                  Sheet birthday:{" "}
                  {birthdayForSheet(text, profile.birthdaySyncFormat) ||
                    "Not set"}
                  .{" "}
                  {profile.birthdaySyncFormat === "month-day"
                    ? "The birth year stays local."
                    : "The birth year is included in Google Sheets."}
                </small>
              </div>
            );
          if (f.type === "timezone")
            return (
              <label key={f.key}>
                {f.label}
                <select
                  aria-label={f.label}
                  value={text}
                  onChange={(e) => change(f, e.target.value)}
                >
                  {!commonProfileTimezones.some(([value]) => value === text) &&
                    !otherProfileTimezones.includes(text) && (
                      <option value={text}>{text || "Choose time zone"}</option>
                    )}
                  <optgroup label="Common time zones">
                    {commonProfileTimezones.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Other time zones">
                    {otherProfileTimezones.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
            );
          return (
            <label
              key={f.key}
              className={f.type === "checkbox" ? "native-check" : undefined}
            >
              {f.label}
              {f.type === "checkbox" ? (
                <input
                  aria-label={f.label}
                  type="checkbox"
                  checked={!!value}
                  onChange={(e) => change(f, e.target.checked)}
                />
              ) : f.type === "select" || f.type === "country" ? (
                <select
                  aria-label={f.label}
                  value={text}
                  onChange={(e) => change(f, e.target.value)}
                >
                  {[...new Set([text, ...selectedOptions])].map((v) => (
                    <option value={v} key={v}>
                      {f.type === "country" && /^[A-Z]{2}$/.test(v)
                        ? regionNames.of(v) || v
                        : v}
                    </option>
                  ))}
                </select>
              ) : (f.type === "textarea" || f.type === "list") &&
                (!privateValue || reveal || f.key === "mvr") ? (
                <textarea
                  aria-label={f.label}
                  rows={f.type === "list" ? 3 : 6}
                  value={text}
                  onChange={(e) =>
                    change(
                      f,
                      f.type === "list"
                        ? e.target.value.split("\n")
                        : e.target.value,
                    )
                  }
                />
              ) : (
                <input
                  aria-label={f.label}
                  autoComplete="off"
                  type={
                    f.type === "date"
                      ? "date"
                      : (privateValue && !reveal) ||
                          (f.type === "password" && !reveal)
                        ? "password"
                        : ["email", "url", "number"].includes(f.type)
                          ? f.type
                          : "text"
                  }
                  value={text}
                  onChange={(e) =>
                    change(
                      f,
                      f.type === "number"
                        ? e.target.value === ""
                          ? ""
                          : Number(e.target.value)
                        : f.type === "list"
                          ? e.target.value.split("\n")
                          : e.target.value,
                    )
                  }
                />
              )}
              {f.key === "ssn" && (
                <small>
                  Last four digits: {ssnLastFour(text) || "Not set"}
                </small>
              )}
            </label>
          );
        })}
    </div>
  );
}
