import { useEffect, useState } from "react";
import type { CareerProfile } from "../../../../shared/career";
import { htmlTemplateInstructions } from "../../../../shared/careerTemplateInstructions";

export function TemplateInstructions({ profile }: { profile: CareerProfile }) {
  const instructions = htmlTemplateInstructions(profile);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setCopied(false);
    setError("");
  }, [instructions]);
  return (
    <section aria-label="HTML template instructions">
      <div className="native-section-heading">
        <div>
          <h3>HTML template instructions</h3>
          <p>
            Copy this guide into your AI chat to create or convert templates.
            Includes this profile's variable names without their values.
          </p>
        </div>
        <button
          type="button"
          onClick={async () => {
            try {
              await window.desktop.copyText(instructions);
              setCopied(true);
              setError("");
            } catch {
              setError("Could not copy. Select and copy the guide below.");
            }
          }}
        >
          {copied ? "Copied" : "Copy instructions"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>View template syntax guide</summary>
        <textarea
          readOnly
          rows={16}
          spellCheck={false}
          aria-label="HTML template generation instructions"
          value={instructions}
        />
      </details>
    </section>
  );
}
