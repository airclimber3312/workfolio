# Aaron generation files

Use these four files in Aaron > AI & templates:

- `resume.html`: the resume layout, with template-owned technology labels and achievement formatting.
- `cover-letter.html`: the cover-letter layout, date and signature.
- `resume-cover-prompt.txt`: original professional/project facts and writing requirements, using exact template-derived camelCase text fields.
- `salary-prompt.txt`: the final USD bid expectation, including the original script's calculation branches and rounding rules performed by AI.

Every generated document data value is a Markdown string. Technologies remain comma-separated text; all achievements for a project arrive together as one Markdown list string with hyphen-prefixed items and actual newline characters. Use **bold**, *italic* and `<u>underline</u>` sparingly. The app renders the content safely; the template retains all page layout and CSS. Both generation prompts can return `Not Valid` for an unsuitable job. Salary returns the calculated final bid range, not the underlying posted range; the app performs no second bid calculation.

The prior source copies and unused template imports have been removed. Re-import these files to update another installation; the existing local Aaron profile is updated directly as part of this change. Bid Prompt remains separate in Profile.
