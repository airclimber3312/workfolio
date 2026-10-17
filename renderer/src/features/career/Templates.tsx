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
        .
      </p>
      <p>
        Scripts, forms and external resources are removed or blocked. Embed
        images as data URLs. CSS and print layouts are retained.
      </p>
      <div className="career-actions">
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
        </div>
      ))}
    </section>
  );
}
