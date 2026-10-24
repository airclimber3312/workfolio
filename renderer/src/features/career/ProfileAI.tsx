import { useState } from "react";
import type { CareerProfile } from "../../../../shared/career";
export function ProfileAI({
  profile,
  perform,
  refresh,
}: {
  profile: CareerProfile;
  perform: (message: string, fn: () => Promise<unknown>) => Promise<void>;
  refresh: () => Promise<void>;
}) {
  const [p, setP] = useState(profile),
    [models, setModels] = useState<string[]>([]);
  const save = () =>
    void perform("Profile AI preferences saved.", async () => {
      await window.desktop.careerSaveProfile(p);
      await refresh();
    });
  return (
    <section className="card">
      <div className="card-heading">
        <div>
          <h2>Models & tailoring instructions</h2>
          <p>
            Uses the shared Poe credential in Settings. Each profile can use
            different text models and prompt files.
          </p>
        </div>
        <button
          onClick={() =>
            void perform("Available models loaded.", async () =>
              setModels(await window.desktop.careerTestPoe()),
            )
          }
        >
          Load available models
        </button>
      </div>
      <div className="career-form-grid">
        {(["generationModel", "salaryModel"] as const).map((key) => (
          <label key={key}>
            {key === "generationModel"
              ? "Resume + cover letter model"
              : "Salary model"}
            <select
              value={p[key]}
              onChange={(e) => setP({ ...p, [key]: e.target.value })}
            >
              <option value="">
                {key === "salaryModel"
                  ? "Use profile document model"
                  : "Use global default"}
              </option>
              {[...new Set([p[key], ...models].filter(Boolean))].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <input
              aria-label={"Custom " + key}
              placeholder="Or enter a Poe model / bot ID"
              value={p[key]}
              onChange={(e) => setP({ ...p, [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      {(["tailoring", "salary"] as const).map((kind) => (
        <details key={kind} open={kind === "tailoring"}>
          <summary>
            {kind === "tailoring"
              ? "Resume & cover letter prompt"
              : "Salary estimation prompt"}{" "}
            ·{" "}
            {p[
              kind === "tailoring" ? "tailoringPromptName" : "salaryPromptName"
            ] || "Built-in instructions"}
          </summary>
          <div className="career-actions">
            <button
              onClick={() =>
                void perform("", async () => {
                  await window.desktop.careerSaveProfile(p);
                  const result = await window.desktop.careerPromptImport(
                    profile.id,
                    kind,
                  );
                  if (result) {
                    await refresh();
                    return "Prompt file loaded.";
                  }
                })
              }
            >
              Select prompt file (.txt / .md / .json)
            </button>
          </div>
          <textarea
            aria-label={kind + " prompt"}
            rows={8}
            value={p[kind === "tailoring" ? "tailoringPrompt" : "salaryPrompt"]}
            placeholder="Additional instructions. Output JSON is validated before documents are rendered."
            onChange={(e) =>
              setP({
                ...p,
                [kind === "tailoring" ? "tailoringPrompt" : "salaryPrompt"]:
                  e.target.value,
              })
            }
          />
        </details>
      ))}
      <details>
        <summary>Bid salary calculation</summary>
        <label className="check-row">
          <input
            type="checkbox"
            checked={p.useScriptBidMath}
            onChange={(e) => setP({ ...p, useScriptBidMath: e.target.checked })}
          />
          Use supplied script bid logic
        </label>
        <p>
          Annualizes hourly pay, applies the profile adjustment, then uses the
          script's spread/midpoint branches. Original JD/estimated range is
          retained separately.
        </p>
        <div className="career-form-grid">
          {(
            [
              "hoursPerYear",
              "salaryAdjustmentPercent",
              "bidRounding",
              "bidUpperAdd",
              "bidNormalSubtract",
              "bidWideSubtract",
            ] as const
          ).map((key) => (
            <label key={key}>
              {
                {
                  hoursPerYear: "Hours per year",
                  salaryAdjustmentPercent: "Adjustment %",
                  bidRounding: "Round to ($)",
                  bidUpperAdd: "Upper bid addition ($)",
                  bidNormalSubtract: "Normal lower subtraction ($)",
                  bidWideSubtract: "Wide lower subtraction ($)",
                }[key]
              }
              <input
                type="number"
                value={p[key]}
                onChange={(e) => setP({ ...p, [key]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
      </details>
      <details>
        <summary>How AI output fills your HTML</summary>
        <p>
          The model returns summary, skills, experience (one entry per source
          role, with experienceId, company, role, dates, projectName and
          bullets), education, coverLetter, score, strengths, gaps and salary.
          The renderer escapes text and builds your job-title-row, job-header,
          project-block and education-entry HTML. The cover letter body goes
          inside .content; your profile name fills .closing. No Apps Script
          runs.
        </p>
      </details>
      <button className="primary" onClick={save}>
        Save models & prompts
      </button>
    </section>
  );
}
