import {
  birthdayDateInput,
  birthdayMonthDay,
  ssnLastFour,
} from "../../../../shared/careerIdentity";
import { ProfileDocumentsView } from "./ProfileDocumentsView";
import { useEffect, useState } from "react";
import {
  type CareerProfile,
  type PrivateProfile,
  type CareerChoices,
  privateSchema,
  profileSchema,
} from "../../../../shared/career";
import { useUnsavedSheet } from "./useUnsavedSheet";
import type { Perform } from "./SheetSetup";
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const countries = Array.from({ length: 26 * 26 }, (_, i) =>
  String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
)
  .filter((code) => code !== "ZZ" && regionNames.of(code) !== code)
  .map((code) => [code, regionNames.of(code) || code])
  .sort((a, b) => a[1].localeCompare(b[1]));

export function ProfileEditor({
  profile,
  busy,
  perform,
  refresh,
  choices,
}: {
  profile: CareerProfile;
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
  choices?: CareerChoices;
}) {
  const [draft, setDraft] = useState(profile),
    [secret, setSecret] = useState<PrivateProfile>(),
    [section, setSection] = useState("Contact"),
    [dirty, setDirty] = useState(false),
    [reveal, setReveal] = useState(false);
  useUnsavedSheet(dirty);
  useEffect(() => {
    let active = true;
    void window.desktop.careerReadPrivate(profile.id).then((v) => {
      if (active) setSecret(v);
    });
    return () => {
      active = false;
    };
  }, [profile.id]);
  const field = (key: keyof CareerProfile, label: string, large = false) => (
    <label key={key}>
      {label}
      {large ? (
        <textarea
          rows={6}
          value={String(draft[key] || "")}
          onChange={(e) => {
            setDraft({ ...draft, [key]: e.target.value });
            setDirty(true);
          }}
        />
      ) : (
        <input
          value={String(draft[key] || "")}
          onChange={(e) => {
            setDraft({ ...draft, [key]: e.target.value });
            setDirty(true);
          }}
        />
      )}
    </label>
  );
  const privateField = (
    key: keyof PrivateProfile,
    label: string,
    large = false,
  ) => (
    <label key={key}>
      {label}
      {large ? (
        <textarea
          rows={5}
          value={secret?.[key] || ""}
          onChange={(e) => {
            setSecret({ ...secret!, [key]: e.target.value });
            setDirty(true);
          }}
        />
      ) : (
        <input
          aria-label={label}
          type={key === "dob" ? "date" : reveal ? "text" : "password"}
          autoComplete="off"
          value={
            key === "dob"
              ? birthdayDateInput(secret?.dob || "")
              : secret?.[key] || ""
          }
          onChange={(e) => {
            setSecret({ ...secret!, [key]: e.target.value });
            setDirty(true);
          }}
        />
      )}
      {key === "ssn" && (
        <small>
          Last four digits:{" "}
          {ssnLastFour(secret?.ssn || draft.ssnLast4) || "Not set"}
        </small>
      )}
      {key === "dob" && (
        <small>
          Sheet birthday: {birthdayMonthDay(secret?.dob || "") || "Not set"}.
          The birth year stays local.
        </small>
      )}
    </label>
  );
  const choice = (
    key: "sex" | "ethnicity" | "country",
    label: string,
    options: string[],
  ) => (
    <label>
      {label}
      <select
        aria-label={label}
        value={draft[key]}
        onChange={(e) => {
          setDraft({ ...draft, [key]: e.target.value } as CareerProfile);
          setDirty(true);
        }}
      >
        {[...new Set([draft[key], ...options])].map((v) => (
          <option key={v} value={v}>
            {key === "country"
              ? countries.find((c) => c[0] === v)?.[1] || v
              : v}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section className="card">
      <div className="native-section-heading">
        <h2>{profile.preferredName || profile.name} / Profile</h2>
        <button
          className="primary"
          disabled={busy || !dirty || !secret}
          onClick={() =>
            void perform("Profile saved.", async () => {
              await window.desktop.careerSaveProfile(
                profileSchema.parse(draft),
                privateSchema.parse(secret),
              );
              setDirty(false);
              await refresh();
            })
          }
        >
          Save profile
        </button>
      </div>
      <nav className="native-profile-tabs">
        {[
          "Contact",
          "Identity",
          "Experience",
          "References & history",
          "Documents",
          "Options",
        ].map((v) => (
          <button
            key={v}
            className={section === v ? "active" : ""}
            onClick={() => setSection(v)}
          >
            {v}
          </button>
        ))}
      </nav>
      <p className="muted">
        Existing Info fields sync to Google Sheets when saved. Additional
        profile details stay in this workspace.
      </p>
      {section === "Contact" && (
        <div className="native-info-grid">
          {field("name", "Full name")}
          {field("preferredName", "Preferred name")}
          {field("email", "Email address")}
          {field("phone", "Phone")}
          {field("linkedin", "LinkedIn URL")}
          {field("github", "GitHub URL")}
          {field("street", "Street address")}
          {field("city", "City")}
          {field("state", "State")}
          {field("postalCode", "Postal code")}
          {choice(
            "country",
            "Country",
            countries.map((c) => c[0]),
          )}
          {field("timezone", "Time zone")}
          {field("currentCompany", "Current company")}
        </div>
      )}
      {section === "Identity" && (
        <>
          <label className="native-check">
            <input
              type="checkbox"
              checked={reveal}
              onChange={(e) => setReveal(e.target.checked)}
            />
            Show private values
          </label>
          <div className="native-info-grid">
            {choice(
              "sex",
              "Sex",
              profileSchema.shape.sex.removeDefault().options,
            )}
            {choice(
              "ethnicity",
              "Ethnicity",
              profileSchema.shape.ethnicity.removeDefault().options,
            )}
            {secret && (
              <>
                {privateField("ssn", "SSN")}
                {privateField("dob", "Date of birth")}
                {privateField("dlNumber", "Driver license number")}
                <label>
                  License country
                  <select
                    value={secret.dlCountry}
                    onChange={(e) => {
                      setSecret({ ...secret, dlCountry: e.target.value });
                      setDirty(true);
                    }}
                  >
                    {[
                      ...new Set([
                        secret.dlCountry,
                        ...countries.map((c) => c[0]),
                      ]),
                    ].map((c) => (
                      <option key={c} value={c}>
                        {countries.find((v) => v[0] === c)?.[1] || c}
                      </option>
                    ))}
                  </select>
                </label>
                {privateField("dlState", "License state")}
                {privateField("emailPassword", "Email password")}
                {privateField("applicationPassword", "Application password")}
                {privateField("mvr", "MVR information", true)}
              </>
            )}
          </div>
        </>
      )}
      {section === "Experience" && (
        <div className="native-info-grid">
          {field("summary", "Professional summary", true)}
          {field("experience", "Verified experience", true)}
          {field("education", "School / education")}
          {field("degree", "Degree")}
          {field("discipline", "Discipline")}
          {field("educationDates", "Education dates")}
          {field("noticePeriod", "Notice period")}
          {field("bidPrompt", "Bid prompt", true)}
          <section className="career-employment">
            <h3>Employment & projects</h3>
            {draft.employment.map((job, index) => (
              <fieldset key={job.id}>
                <legend>Experience {index + 1}</legend>
                {(
                  [
                    "company",
                    "role",
                    "dates",
                    "projectName",
                    "location",
                    "details",
                  ] as const
                ).map((key) => (
                  <label key={key}>
                    {key}
                    <textarea
                      rows={key === "details" ? 4 : 1}
                      value={job[key] || ""}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          employment: draft.employment.map((v, i) =>
                            i === index ? { ...v, [key]: e.target.value } : v,
                          ),
                        });
                        setDirty(true);
                      }}
                    />
                  </label>
                ))}
                <button
                  onClick={() => {
                    setDraft({
                      ...draft,
                      employment: draft.employment.filter(
                        (v) => v.id !== job.id,
                      ),
                    });
                    setDirty(true);
                  }}
                >
                  Remove experience
                </button>
              </fieldset>
            ))}
            <button
              onClick={() => {
                setDraft({
                  ...draft,
                  employment: [
                    ...draft.employment,
                    {
                      id: crypto.randomUUID(),
                      company: "",
                      role: "",
                      dates: "",
                      location: "",
                      details: "",
                    },
                  ],
                });
                setDirty(true);
              }}
            >
              Add employment / project
            </button>
          </section>
        </div>
      )}
      {section === "References & history" && (
        <div className="native-info-grid">
          {field("references", "Reference check information", true)}
          {field("addressHistory", "Address history", true)}
        </div>
      )}
      {section === "Documents" && (
        <ProfileDocumentsView
          profileId={profile.id}
          busy={busy || dirty}
          perform={perform}
          refresh={refresh}
        />
      )}
      {section === "Options" && (
        <>
          <p>
            Shared catalogs are edited in Shared lists. Choose eligible resume
            types in this profile's Blacklist tab.
          </p>
          <fieldset className="native-stack-picker">
            <legend>Apply statuses available to this profile</legend>
            {[
              ...new Set([
                ...(choices?.applyStatuses || []),
                ...draft.applyStatusOptions,
              ]),
            ].map((value) => (
              <label key={value}>
                <input
                  type="checkbox"
                  checked={draft.applyStatusOptions.includes(value)}
                  onChange={(e) => {
                    setDraft({
                      ...draft,
                      applyStatusOptions: e.target.checked
                        ? [...draft.applyStatusOptions, value]
                        : draft.applyStatusOptions.filter((v) => v !== value),
                    });
                    setDirty(true);
                  }}
                />
                {value}
              </label>
            ))}
          </fieldset>
        </>
      )}
    </section>
  );
}
