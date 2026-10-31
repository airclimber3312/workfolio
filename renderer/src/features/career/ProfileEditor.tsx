import { useEffect, useState } from "react";
import {
  type CareerProfile,
  type PrivateProfile,
  type CareerChoices,
  profileSchema,
  profileStates,
  privateSchema,
} from "../../../../shared/career";
import {
  getProfileFields,
  type ProfileField,
} from "../../../../shared/careerProfileFields";
import { ProfileDocumentsView } from "./ProfileDocumentsView";
import { TemplateFieldsEditor } from "./TemplateFieldsEditor";
import { ProfileFieldSetup } from "./ProfileFieldSetup";
import { DynamicProfileFields } from "./DynamicProfileFields";
import { useUnsavedSheet } from "./useUnsavedSheet";
import type { Perform } from "./SheetSetup";
export function ProfileEditor({
  profile,
  busy,
  perform,
  refresh,
  choices,
  initialSection = "Contact",
}: {
  profile: CareerProfile;
  busy: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
  choices?: CareerChoices;
  initialSection?: string;
}) {
  const fieldsOnly = initialSection === "Template fields";
  const [draft, setDraft] = useState(profile),
    [secret, setSecret] = useState<PrivateProfile>(),
    [section, setSection] = useState(initialSection),
    [dirty, setDirty] = useState(false),
    [reveal, setReveal] = useState(false),
    [editingEnabled, setEditingEnabled] = useState(false);
  useUnsavedSheet(dirty);
  useEffect(() => {
    let active = true;
    setEditingEnabled(false);
    void window.desktop.careerReadPrivate(profile.id).then((v) => {
      if (active) setSecret(v);
    });
    return () => {
      active = false;
    };
  }, [profile.id]);
  useEffect(() => {
    if (!dirty) setDraft(profile);
  }, [profile.updatedAt, dirty]);
  const edit = (p: CareerProfile, s = secret) => {
    setDraft(p);
    if (s) setSecret(s);
    setDirty(true);
  };
  const privacy = (
    field: ProfileField,
    hidden: boolean,
    type?: ProfileField["type"],
  ) => {
    if (!secret) return;
    const publicValues = { ...draft.extraFields },
      privateValues = { ...secret.extraFields };
    const value = (field.private ? privateValues : publicValues)[field.key];
    delete publicValues[field.key];
    delete privateValues[field.key];
    if (value !== undefined)
      (hidden ? privateValues : publicValues)[field.key] = value;
    edit(
      {
        ...draft,
        extraFields: publicValues,
        fieldDefinitions: getProfileFields(draft).map((f) =>
          f.key === field.key
            ? { ...f, private: hidden, ...(type ? { type } : {}) }
            : f,
        ),
      },
      { ...secret, extraFields: privateValues },
    );
  };
  return (
    <section className="card">
      <div className="native-section-heading">
        <h2>
          {profile.label || profile.preferredName || profile.name} /{" "}
          {fieldsOnly ? "Template fields" : "Profile"}
        </h2>
        <div className="career-profile-actions">
          <label className="native-check career-edit-toggle">
            <input
              type="checkbox"
              aria-label="Enable profile editing"
              checked={editingEnabled}
              onChange={(e) => setEditingEnabled(e.target.checked)}
            />
            Enable editing
          </label>
          <label className="native-check career-edit-toggle">
            <input
              type="checkbox"
              checked={reveal}
              onChange={(e) => setReveal(e.target.checked)}
            />
            Show private values
          </label>
          <button
            className="primary"
            disabled={busy || !editingEnabled || !secret}
            onClick={() =>
              void perform("Profile saved.", async () => {
                await window.desktop.careerSaveProfile(
                  profileSchema.parse({
                    ...draft,
                    fieldDefinitions: getProfileFields(draft),
                  }),
                  privateSchema.parse(secret),
                );
                setDirty(false);
                setEditingEnabled(false);
                await refresh();
              })
            }
          >
            Save profile
          </button>
        </div>
      </div>
      {!fieldsOnly && (
        <nav className="native-profile-tabs" aria-label="Profile details">
          {[
            "Contact",
            "Identity",
            "Experience",
            "References & history",
            "Documents",
            "Options",
            "Field setup",
          ].map((tab) => (
            <button
              key={tab}
              className={section === tab ? "active" : ""}
              onClick={() => setSection(tab)}
            >
              {tab}
            </button>
          ))}
        </nav>
      )}
      <p className="muted">
        Manage field visibility, order and sheet syncing, or add custom fields, in Field
        setup. First, middle and last name stay local unless syncing is enabled
        for them.
      </p>
      <fieldset className="career-edit-lock" disabled={!editingEnabled || busy}>
        {section === "Field setup" && (
          <ProfileFieldSetup
            profile={draft}
            onChange={(p) => edit(p)}
            onPrivacyChange={privacy}
          />
        )}
        {[
          "Contact",
          "Identity",
          "Experience",
          "References & history",
          "Options",
        ].includes(section) &&
          secret && (
            <DynamicProfileFields
              profile={draft}
              secret={secret}
              tab={section}
              reveal={reveal}
              onChange={edit}
              onPassword={() =>
                void perform("", async () => {
                  const password =
                    await window.desktop.careerGeneratePassword();
                  setSecret((previous) => ({
                    ...previous!,
                    applicationPassword: password,
                  }));
                  setDirty(true);
                })
              }
            />
          )}
        {section === "Template fields" && (
          <TemplateFieldsEditor
            profile={draft}
            onChange={(p) => edit(p)}
            editingEnabled={editingEnabled}
          />
        )}
        {section === "Options" && (
          <>
            <label className="career-profile-status-field">
              Profile status
              <select aria-label="Profile status" value={draft.status}
                onChange={event => edit({ ...draft, status: event.target.value as CareerProfile["status"] })}>
                {profileStates.map(status => <option key={status} value={status}>{status}</option>)}
              </select>
              <small>Batch Select all includes Active profiles with complete setup.</small>
            </label>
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
                    onChange={(e) =>
                      edit({
                        ...draft,
                        applyStatusOptions: e.target.checked
                          ? [...draft.applyStatusOptions, value]
                          : draft.applyStatusOptions.filter((v) => v !== value),
                      })
                    }
                  />
                  {value}
                </label>
              ))}
            </fieldset>
          </>
        )}
      </fieldset>
      {section === "Documents" && (
        <ProfileDocumentsView
          profileId={profile.id}
          busy={busy}
          perform={perform}
          refresh={refresh}
          editingEnabled={editingEnabled}
        />
      )}
    </section>
  );
}
