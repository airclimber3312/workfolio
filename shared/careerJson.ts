/** The same JSON contract is used by the model request and the template UI. */
export const standardResumeJson = {
  summary: "Professional summary",
  skills: ["Confirmed skill"],
  experience: [
    {
      company: "Actual employer",
      role: "Actual role",
      dates: "Actual dates",
      experienceId: "00000000-0000-4000-8000-000000000000",
      projectName: "Verified project name, or empty string",
      bullets: ["Evidence-based achievement"],
    },
  ],
  education: ["Actual education"],
  coverLetter: "Cover letter text",
  score: 0,
  strengths: ["Evidence from supplied profile"],
  gaps: ["Unmet job requirements"],
  salary: {
    min: 100000,
    max: 150000,
    period: "Annual",
    source: "AI estimate",
    explanation:
      "Estimated USD range based on role, seniority and location; not verified against live market data.",
  },
};
export const salaryJson = {
  found: true,
  is_estimated: false,
  is_range: true,
  currency: "$",
  min_annual_k: 130,
  max_annual_k: 170,
  explanation: "Reason for the extracted or estimated salary",
};
const originalProjects = [
  "observe_ai_investigation",
  "observe_apm",
  "observe_kubernetes",
  "blend_mortgage_originations",
  "blend_consumer_banking",
  "blend_financial_verification",
  "blend_digital_mortgage",
  "meta_ads_manager",
];
export function hasOriginalResumePrompt(prompt: string) {
  return (
    /"observe_ai_investigation"/.test(prompt) && /"cover_letter"/.test(prompt)
  );
}
export function resumeJsonContract(
  resumeHtml = "",
  coverHtml = "",
  prompt = "",
) {
  const builtIn = new Set(["summaryHtml", "techStackHtml", "coverLetterHtml"]);
  const sections = [
    ...new Set(
      [
        ...(resumeHtml + "\n" + coverHtml).matchAll(
          /(?:\{\{\s*|data\.)([a-zA-Z][a-zA-Z0-9]*Html)(?:\s*\}\}|\s*\?>)/g,
        ),
      ]
        .map((match) => match[1])
        .filter((key) => !builtIn.has(key)),
    ),
  ];
  const keys = sections.map((key) =>
    key
      .replace(/Html$/, "")
      .replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase()),
  );
  const original = hasOriginalResumePrompt(prompt);
  if (!keys.length && !original)
    return {
      kind: "standard" as const,
      example: standardResumeJson,
      sections: [] as string[],
    };
  const arrays = keys.length
    ? keys
    : originalProjects.flatMap((key) => [key, key + "_tech_stack"]);
  const example: Record<string, unknown> = {
    summary: "Professional summary",
    tech_stack: ["Confirmed skill"],
  };
  for (const key of arrays)
    example[key] = [
      key.endsWith("_tech_stack")
        ? "Confirmed project technology"
        : "Evidence-based project achievement",
    ];
  example.cover_letter = "Cover letter text without a signature";
  return { kind: "projects" as const, example, sections: arrays };
}
