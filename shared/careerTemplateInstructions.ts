import type { CareerProfile } from "./career";
import { localTemplateKeys } from "./careerTemplateData";

export function htmlTemplateInstructions(profile: CareerProfile) {
  const localKeys = [...localTemplateKeys(profile)].sort();
  return `Create compatible resume and cover-letter HTML templates for Workfolio.
Return each template as a separate complete HTML document. When adapting existing templates, preserve all existing tags, CSS, fixed text and layout unless I explicitly request changes. Change only template syntax; add repeated markup only where arrays require it.

SUPPORTED SYNTAX
- Text: {{data.summary}}. Keys must be camelCase and match the response JSON exactly.
- Optional section: {{#if data.projectName}}<p>{{data.projectName}}</p>{{/if}}. Empty text and empty arrays hide the section. No else, comparisons or expressions.
- Array: {{#each data.companyExperience}}<p>{{this}}</p>{{/each}}. The field must be an array of strings, not objects. {{this}} is the current string and works only inside a loop. Use one <p> per line; do not add <ul> or <li> unless requested.
- Skills example: {{#each data.techStack}}<p class="skill-line">{{this}}</p>{{/each}}. Reuse an existing class when present; do not invent CSS when preserving a supplied template.
- Close every conditional and loop with the matching {{/if}} or {{/each}}.
- Do not use JavaScript, Apps Script <? ... ?>, functions, array indexing, object loops, helpers, {{profile.key}} or {{template.key}} in HTML. HTML variables always use data.key.

LOCAL VALUES VERSUS AI CONTENT
The following keys are supplied locally for this profile, not returned by AI:
${localKeys.map((key) => "data." + key).join(", ")}
These values are escaped plain text. Contact fields come from the profile; saved template-field overrides take precedence. today uses the profile time zone; date, company and jobTitle use the job. Set profile-specific fixed values in Template fields and reference them as {{data.yourKey}}.
All other template keys are dynamic AI content. Normal placeholders require strings; fields used in #each require arrays of strings. Do not use one key as both scalar text and an array. Keep attribute values, such as href, as plain text strings.

MARKDOWN AND PRESENTATION
Dynamic body text and loop items support **bold**, *italic*, Markdown paragraphs, and <u>underline</u>. Attributes and local values do not render Markdown. Do not return raw HTML inside AI values (except <u> for underline). Put paragraph/line layout in the template; array items inside <p> should contain inline text, without Markdown list markers when bullets are not wanted.
Use self-contained HTML/CSS with @page for PDF layout. No scripts or external stylesheets; use embedded data images when needed.

MATCHING AI RESPONSE
Return only dynamic fields required by the combined resume and cover-letter templates, for example:
{
  "status": "Done",
  "data": {
    "summary": "Verified professional summary",
    "techStack": ["**Languages:** Verified skills", "**Tools:** Verified tools"],
    "companyExperience": ["First verified achievement", "Second verified achievement"],
    "coverLetterBody": "Opening paragraph.\\n\\nSecond paragraph."
  }
}
This is illustrative: choose the exact dynamic keys used in the templates. Never add local contact values to the AI response. For an unsuitable job use {"status":"Not Valid","data":{},"reason":"Explanation"}. AI does not return Failed; the app handles invalid or incomplete responses as failures.
After import, Workfolio derives the accepted JSON from the selected templates. Import and select both files, then save generation settings.`;
}
