import { EmploymentTables, BlacklistTables } from "./ProfileTables";
import { useState, type ReactNode } from "react";
import DOMPurify from "dompurify";
import { Save, Lock, FileUp, Trash2, KeyRound } from "lucide-react";
import {
  profileStates,
  type CareerProfile,
  type PrivateProfile,
} from "../../../../shared/career";

export function Field({
  label,
  children,
  wide = false,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <label className={"career-field" + (wide ? " wide" : "")}>
      <span>{label}</span>
      {children}
    </label>
  );
}
const codes =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(
    " ",
  );
const names = new Intl.DisplayNames(["en"], { type: "region" }),
  countries = codes
    .map((code) => ({ code, name: names.of(code) || code }))
    .sort((a, b) => a.name.localeCompare(b.name));
const timezones = [
  ...new Set([
    "UTC",
    "America/Los_Angeles",
    ...((Intl as any).supportedValuesOf?.("timeZone") || []),
  ]),
] as string[];
export function CountrySelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {countries.map((c) => (
        <option key={c.code} value={c.code}>
          {c.name}
        </option>
      ))}
    </select>
  );
}
export function ProfileEditor({
  profile,
  busy,
  perform,
  onSaved,
  onDirty,
}: {
  profile: CareerProfile;
  busy: boolean;
  perform: (message: string, action: () => Promise<unknown>) => Promise<void>;
  onSaved: () => Promise<void>;
  onDirty: (dirty: boolean) => void;
}) {
  const [skills, setSkills] = useState(profile.skills.join(", ")),
    [stacks, setStacks] = useState(profile.allowedStacks.join(", ")),
    [globalCompanies, setGlobalCompanies] = useState(profile.globalBlacklist);
  const [p, setP] = useState(profile),
    [privateData, setPrivate] = useState<PrivateProfile | null>(null),
    [reveal, setReveal] = useState(false);
  const update = <K extends keyof CareerProfile>(
    key: K,
    value: CareerProfile[K],
  ) => {
    setP((old) => ({ ...old, [key]: value }));
    onDirty(true);
  };
  const input = (key: keyof CareerProfile, label: string, type = "text") => (
    <Field label={label}>
      <input
        type={type}
        value={String(p[key] ?? "")}
        onChange={(e) => update(key, e.target.value as never)}
      />
    </Field>
  );
  const area = (key: keyof CareerProfile, label: string) => (
    <Field label={label} wide>
      <textarea
        rows={5}
        value={String(p[key] ?? "")}
        onChange={(e) => update(key, e.target.value as never)}
      />
    </Field>
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void perform("Profile saved.", async () => {
          await window.desktop.careerSaveProfile(
            {
              ...p,
              skills: skills
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              allowedStacks: stacks
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              blacklist: p.blacklist.filter((b) => b.company.trim()),
            },
            privateData || undefined,
            globalCompanies.map((s) => s.trim()).filter(Boolean),
          );
          onDirty(false);
          await onSaved();
        });
      }}
    >
      <div className="career-detail-heading">
        <div>
          <h2>Profile information</h2>
          <p>Career facts, contact details and local identity records.</p>
        </div>
        <button className="primary" disabled={busy}>
          <Save size={15} />
          Save profile
        </button>
      </div>
      <fieldset disabled={busy} className="career-fieldset">
        <div className="career-form-grid">
          {input("name", "Full name")}
          {input("preferredName", "Preferred name")}
          <Field label="Profile status">
            <select
              value={p.status}
              onChange={(e) =>
                update("status", e.target.value as CareerProfile["status"])
              }
            >
              {profileStates.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          {input("email", "Email address", "email")}
          {input("phone", "Phone")}
          {input("currentCompany", "Current company")}
          {input("linkedin", "LinkedIn URL", "url")}
          {input("github", "GitHub URL", "url")}
          <Field label="Country">
            <CountrySelect
              value={p.country}
              onChange={(v) => update("country", v)}
            />
          </Field>
          {input("street", "Street address")}
          {input("city", "City")}
          {input("state", "State / province")}
          {input("postalCode", "Postal code")}
          <Field label="Time zone">
            <select
              value={p.timezone}
              onChange={(e) => update("timezone", e.target.value)}
            >
              {timezones.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="Sex">
            <select
              value={p.sex}
              onChange={(e) =>
                update("sex", e.target.value as CareerProfile["sex"])
              }
            >
              {["Male", "Female", "Other", "Prefer not to say"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <Field label="Ethnicity">
            <select
              value={p.ethnicity}
              onChange={(e) =>
                update(
                  "ethnicity",
                  e.target.value as CareerProfile["ethnicity"],
                )
              }
            >
              {[
                "Asian",
                "Black or African American",
                "Hispanic or Latino",
                "White",
                "Native American",
                "Pacific Islander",
                "Two or more races",
                "Other",
                "Prefer not to say",
              ].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
        </div>
        <details className="career-section" open>
          <summary>Professional background</summary>
          <div className="career-form-grid">
            {area("summary", "Professional summary")}
            <div className="wide">
              <EmploymentTables profile={p} onChange={update} />
            </div>
            {(p.experience || p.education) && (
              <details className="wide">
                <summary>Previously entered background</summary>
                {area("experience", "Previously entered work history")}
                {area("education", "Previously entered education")}
              </details>
            )}
            <Field label="Skills · comma separated" wide>
              <input
                value={skills}
                onChange={(e) => {
                  setSkills(e.target.value);
                  onDirty(true);
                }}
              />
            </Field>
            {input("noticePeriod", "Notice period")}
            {area(
              "references",
              "Reference check information · stays off AI requests and Sheets",
            )}
            {area(
              "addressHistory",
              "Address history · stays off AI requests and Sheets",
            )}
          </div>
        </details>
        <details className="career-section">
          <summary>Salary & bid calculation</summary>
          <div className="career-form-grid">
            {(
              [
                "salaryMin",
                "salaryMax",
                "hoursPerYear",
                "salaryAdjustmentPercent",
                "bidRate",
              ] as const
            ).map((key, i) => (
              <Field
                key={key}
                label={
                  [
                    "Annual salary target · minimum",
                    "Annual salary target · maximum",
                    "Working hours per year",
                    "Salary adjustment (%)",
                    "Cost per applied bid (USD)",
                  ][i]
                }
              >
                <input
                  type="number"
                  min={
                    key === "hoursPerYear"
                      ? 1
                      : key === "salaryAdjustmentPercent"
                        ? -90
                        : 0
                  }
                  step="any"
                  value={p[key]}
                  onChange={(e) => update(key, Number(e.target.value))}
                />
              </Field>
            ))}
          </div>
          <p>
            Annual salary = hourly rate × working hours. Bid cost = applied
            applications × your configured bid rate.
          </p>
        </details>
        <details className="career-section">
          <summary>
            <Lock size={14} /> Private identity & passwords
          </summary>
          <p>
            Encrypted using your OS account. Date of birth, last four SSN digits and the application password sync with the linked Info tab. All private values are excluded from AI
            prompts and clipboard job logs.
          </p>
          {!privateData ? (
            <button
              type="button"
              onClick={() =>
                void perform("", async () =>
                  setPrivate(await window.desktop.careerPrivate(p.id)),
                )
              }
            >
              <Lock size={14} />
              Unlock private fields
            </button>
          ) : (
            <>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={reveal}
                  onChange={(e) => setReveal(e.target.checked)}
                />
                Show private values
              </label>
              <div className="career-form-grid">
                {(
                  [
                    "ssn",
                    "dlNumber",
                    "dlState",
                    "dob",
                    "emailPassword",
                    "applicationPassword",
                    "mvr",
                  ] as const
                ).map((key, i) => (
                  <Field
                    key={key}
                    label={
                      [
                        "SSN (last 4 digits)",
                        "Driver’s license number",
                        "License state / province",
                        "Date of birth",
                        "Email password",
                        "Application password",
                        "MVR / driving record notes",
                      ][i]
                    }
                  >
                    <input
                      autoComplete="off"
                      type={reveal ? "text" : "password"}
                      value={privateData[key]}
                      onChange={(e) => {
                        setPrivate({ ...privateData, [key]: e.target.value });
                        onDirty(true);
                      }}
                    />
                  </Field>
                ))}
                <Field label="License country">
                  <CountrySelect
                    value={privateData.dlCountry}
                    onChange={(v) => {
                      setPrivate({ ...privateData, dlCountry: v });
                      onDirty(true);
                    }}
                  />
                </Field>
              </div>
              <button
                type="button"
                onClick={() =>
                  void perform(
                    "Strong password generated. Save profile to keep it.",
                    async () => {
                      setPrivate({
                        ...privateData,
                        applicationPassword:
                          await window.desktop.careerPassword(),
                      });
                      onDirty(true);
                    },
                  )
                }
              >
                <KeyRound size={14} />
                Generate application password
              </button>
              <button
                type="button"
                onClick={() => {
                  if (
                    !window.confirm(
                      "Lock private fields? Save the profile first to keep any private edits.",
                    )
                  )
                    return;
                  setPrivate(null);
                  setReveal(false);
                }}
              >
                Lock fields
              </button>
            </>
          )}
        </details>
        <details className="career-section">
          <summary>LinkedIn · saved HTML</summary>
          <p>
            View an uploaded LinkedIn HTML snapshot locally. Scripts and remote
            resources are blocked. Add verified facts to the professional
            background before generation.
          </p>
          <button
            type="button"
            onClick={() =>
              void perform("LinkedIn snapshot imported.", async () => {
                const result = await window.desktop.careerImportHtml(
                  p.id,
                  "linkedin",
                );
                if (!result) return null;
                await onSaved();
              })
            }
          >
            <FileUp size={14} />
            Import LinkedIn HTML
          </button>
          {p.linkedinHtml && (
            <iframe
              title="LinkedIn profile snapshot"
              sandbox=""
              srcDoc={
                '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; img-src data:;">' +
                DOMPurify.sanitize(p.linkedinHtml)
              }
              className="career-preview"
            />
          )}
        </details>
        <details className="career-section">
          <summary>Company blacklist & allowed technology stacks</summary>
          <BlacklistTables
            profile={p}
            globalCompanies={globalCompanies}
            onGlobal={(v) => {
              setGlobalCompanies(v);
              onDirty(true);
            }}
            onChange={(v) => update("blacklist", v)}
          />
          <Field label="Allowed technology stacks"><div className="toggle-row">{[...new Set(['Golang','Java','Node.js','Python','Not Valid','React','Angular','Data','AI','DevOps',...profile.allowedStacks])].map(stack=><label key={stack}><input type="checkbox" checked={stacks.split(',').map(s=>s.trim()).includes(stack)} onChange={e=>{const values=stacks.split(',').map(s=>s.trim()).filter(Boolean);setStacks((e.target.checked?[...values,stack]:values.filter(s=>s!==stack)).join(', '));onDirty(true);}}/>{stack}</label>)}</div></Field>
        </details>
        <div className="career-form-actions">
          <button className="primary">
            <Save size={14} />
            Save profile
          </button>
          <button
            className="danger"
            type="button"
            onClick={() =>
              void perform("Profile deleted.", async () => {
                if (!(await window.desktop.careerDeleteProfile(p.id)))
                  return false;
                onDirty(false);
                await onSaved();
              })
            }
          >
            <Trash2 size={14} />
            Delete profile
          </button>
        </div>
      </fieldset>
    </form>
  );
}
