# Aaron original generation files

In Aaron > AI & templates, load `resume-cover-prompt.txt` as the resume/cover generation prompt and `salary-prompt.txt` as the salary prompt. Import `resume.html` and `cover-letter.html` as the matching HTML templates, select them and save generation settings.

The resume prompt is extracted from your original Apps Script. The salary prompt now requests the final AI-recommended range with no application-side bid arithmetic; the previous extraction prompt is preserved as `salary-prompt.original.txt`. Candidate location is supplied from the profile. The resume prompt retains the supplied project facts and requirements, with its response examples updated to `{ "status": "Done", "data": { ... } }` and camelCase keys matching the HTML exactly. The previous resume prompt is preserved in `resume-cover-prompt.original.txt`.

The HTML files keep your supplied layout and CSS. Apps Script presentation variables use Workfolio placeholders such as `{{data.coverLetterBody}}`; Aaron's original header/contact values come from your script. `resume.original.html` preserves the pasted resume source byte-for-byte. `cover-letter.original.html` retains the supplied cover design in Apps Script presentation syntax.

The Info tab's Bid Prompt is separate: edit that in Profile > Experience. It is for answering during bids and is not used as the resume-generation prompt.

Profile > Template fields contains linked Contact values and additional fixed key/value fields. These values and automatic dates are inserted locally and excluded from the AI response contract. The JSON preview lists their exact keys separately.

All dynamic fields are plain text strings, including keys ending in Html. The ready-to-import HTML uses CSS white-space: pre-line for multiline values; the renderer never inserts lists or project markup. Re-import the updated HTML and TXT files for this text-only format. The original reference copies remain unchanged.
