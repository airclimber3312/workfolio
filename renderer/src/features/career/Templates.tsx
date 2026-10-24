import { FileUp, Trash2 } from "lucide-react";
import type { CareerTemplate } from "../../../../shared/career";
export function Templates({
  profileId,
  templates,
  busy,
  perform,
  refresh,
}: {
  profileId: string;
  templates: CareerTemplate[];
  busy: boolean;
  perform: (message: string, action: () => Promise<unknown>) => Promise<void>;
  refresh: () => Promise<void>;
}) {
  return (
    <section className="card">
      <div className="card-heading">
        <div>
          <h2>Document templates</h2>
          <p>
            Import your resume and cover letter HTML layouts. Built-in layouts
            work immediately.
          </p>
        </div>
      </div>
      <p>
        Put <code>{"{{content}}"}</code> where the generated resume or cover
        letter belongs. Available placeholders:{" "}
        <code>
          {
            "{{name}}, {{fullName}}, {{contact}}, {{email}}, {{phone}}, {{city}}, {{state}}, {{linkedin}}, {{github}}, {{company}}, {{jobTitle}}, {{summary}}, {{skills}}, {{date}}, {{resume}}, {{coverLetter}}"
          }
        </code>
        . Repeating sections:{" "}
        <code>{"{{experience}}, {{education}}, {{skillLines}}"}</code>. Your
        uploaded Apps Script-style template is converted automatically; no
        template scripts run.
      </p>
      <p>
        Scripts, forms and external resources are removed or blocked. Embed
        images as data URLs. CSS and print layouts are retained.
      </p>
      <div className="career-template-gallery">
        {[
          ["original", "Your original blue layout"],
          ["slate", "Slate"],
          ["emerald", "Emerald"],
          ["classic", "Classic serif"],
          ["compact", "Compact"],
          ["minimal", "Minimal"],
        ].map(([id, name]) => (
          <article key={id}>
            <h3>{name}</h3>
            <p>
              Same structured content, with an optional presentation variant.
            </p>
            {(["resume", "cover"] as const).map((kind) => (
              <button
                key={kind}
                disabled={busy}
                onClick={() =>
                  void perform("Template added to this profile.", async () => {
                    await window.desktop.careerTemplatePreset(
                      profileId,
                      kind,
                      id,
                    );
                    await refresh();
                  })
                }
              >
                Add {kind === "cover" ? "cover letter" : "resume"}
              </button>
            ))}
          </article>
        ))}
      </div>
      <div className="career-actions">
        {(["resume", "cover"] as const).map((kind) => (
          <button
            key={"sample" + kind}
            disabled={busy}
            onClick={() =>
              void perform("", async () => {
                const file = await window.desktop.careerSampleTemplate(kind);
                return file ? "Sample template saved." : undefined;
              })
            }
          >
            Download sample {kind === "cover" ? "cover letter" : "resume"}
          </button>
        ))}
        {(["resume", "cover"] as const).map((kind) => (
          <button
            key={kind}
            disabled={busy}
            onClick={() =>
              void perform("", async () => {
                const value = await window.desktop.careerImportHtml(
                  profileId,
                  kind,
                );
                if (value) {
                  await refresh();
                  return "Template imported.";
                }
              })
            }
          >
            <FileUp size={14} />
            Import {kind === "cover" ? "cover letter" : "resume"} HTML
          </button>
        ))}
      </div>
      {templates.map((t) => (
        <div className="career-template" key={t.id}>
          <div>
            <b>{t.name}</b>
            <small>{t.kind === "cover" ? "Cover letter" : "Resume"}</small>
          </div>
          <button
            title="Delete template"
            disabled={busy}
            onClick={() =>
              void perform("Template deleted.", async () => {
                await window.desktop.careerDeleteTemplate(profileId, t.id);
                await refresh();
              })
            }
          >
            <Trash2 size={14} />
          </button>
          <button
            disabled={busy}
            onClick={() =>
              void perform("Profile default template saved.", async () => {
                const snapshot = await window.desktop.careerSnapshot(profileId),
                  p = snapshot.profiles.find((p) => p.id === profileId)!;
                await window.desktop.careerSaveProfile({
                  ...p,
                  [t.kind === "resume"
                    ? "defaultResumeTemplate"
                    : "defaultCoverTemplate"]: t.id,
                });
                await refresh();
              })
            }
          >
            Use for this profile
          </button>
        </div>
      ))}
    </section>
  );
}
