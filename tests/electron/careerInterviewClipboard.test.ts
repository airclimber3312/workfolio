import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { parseInterviewClipboard, interviewClipboardValues } from "../../shared/careerInterviewClipboard";
import { callSchema } from "../../shared/careerCalls";
import { meetingLinkTarget } from "../../shared/careerMeetingLink";
import { buildInterviewPrompt } from "../../shared/careerCallReminders";

it("detects tracker row columns without headers, preserving salary and resume stack while ignoring rounds", () => {
  const result = parseInterviewClipboard('Senior Engineer\tExample\thttps://example.com/jobs/1\t"Build React apps\nwith TypeScript"\tReact\tJD: $140k - $170k\thttps://drive.google.com/file/d/resume\tOnsite only\tIntro(11/3)\tTech(11/5)');
  expect(interviewClipboardValues(result.rows[0], result.mapping)).toEqual({ title: "Senior Engineer", company: "Example", jobUrl: "https://example.com/jobs/1", jobDescription: "Build React apps\nwith TypeScript", resumeStack: "React", salaryExpectation: "JD: $140k - $170k", resumeUrl: "https://drive.google.com/file/d/resume", notes: "Onsite only" });
});

it("uses reordered headers and actual HTML hyperlink URLs instead of displayed labels", () => {
  const html = '<table><tr><th>Company Name</th><th>Resume Link</th><th>Job Title</th><th>Interview Link</th><th>Salary Expectation</th></tr><tr><td>A &amp; B</td><td><a href="https://drive.google.com/file/d/1">Open resume</a></td><td>Engineer</td><td><a href="https://teams.microsoft.com/l/meetup-join/123">Join</a></td><td>$150k</td></tr></table>';
  const result = parseInterviewClipboard("", html);
  expect(interviewClipboardValues(result.rows[0], result.mapping)).toEqual({ company: "A & B", resumeUrl: "https://drive.google.com/file/d/1", title: "Engineer", meetingUrl: "https://teams.microsoft.com/l/meetup-join/123", salaryExpectation: "$150k" });
});

it("recognizes native Workfolio rows with and without Num, leaving application dates out", () => {
  for (const prefix of ["11/3/2026\t", "21\t2026-11-03\t"]) {
    const result = parseInterviewClipboard(prefix + "Engineer\tExample\thttps://example.com/job\tBuild systems\tReact\t$160k\tApplied\tNote\thttps://example.com/resume\thttps://example.com/cover");
    expect(interviewClipboardValues(result.rows[0], result.mapping)).toEqual({ title: "Engineer", company: "Example", jobUrl: "https://example.com/job", jobDescription: "Build systems", resumeStack: "React", salaryExpectation: "$160k", notes: "Note", resumeUrl: "https://example.com/resume" });
  }
});

it("preserves quoted TSV cells, escaped quotes, empty cells, multiple rows and CRLF", () => {
  const result = parseInterviewClipboard('Company\tJob Title\tNotes\r\nExample\t"Engineer \"\"II\"\""\t"Line one\nLine two"\r\nOther\t\tLast\r\n');
  expect(result.rows).toHaveLength(2);
  expect(interviewClipboardValues(result.rows[0], result.mapping)).toEqual({ company: "Example", title: 'Engineer "II"', notes: "Line one\nLine two" });
  expect(interviewClipboardValues(result.rows[1], result.mapping)).toEqual({ company: "Other", notes: "Last" });
});

it("keeps unknown columns unmapped and lets the user assign fields", () => {
  const result = parseInterviewClipboard("Example\tCustom role");
  expect(result.mapping).toEqual(["ignore", "ignore"]);
  expect(interviewClipboardValues(result.rows[0], ["company", "title"])).toEqual({ company: "Example", title: "Custom role" });
  expect(() => parseInterviewClipboard("Company\tJob Title")).toThrow("Include a data row");
  expect(() => parseInterviewClipboard("")).toThrow("Copy a sheet row");
  expect(() => parseInterviewClipboard("x".repeat(2_000_001))).toThrow("smaller range");
  expect(() => interviewClipboardValues([{ text: "x".repeat(501) }], ["company"])).toThrow("Company is too long");
});

it("imports the resume stack from labeled columns and includes it in preparation prompts", () => {
  for (const header of ["Resume", "Resume Type", "Resume Stack", "Stack", "Tech Stack"]) {
    const imported = parseInterviewClipboard(`Company\t${header}\nExample\t.NET`);
    const values = interviewClipboardValues(imported.rows[0], imported.mapping);
    const call = callSchema.parse({ ...values, id: randomUUID(), profileId: randomUUID(), stage: "Intro", startsAt: "2026-11-03T18:00:00Z", duration: 30, outcome: "Scheduled" });
    expect(call.resumeStack).toBe(".NET");
    expect(buildInterviewPrompt("Prepare {{resumeStack}} answers", call)).toBe("Prepare .NET answers");
  }
});

it("does not confuse Applied with the resume URL when status and blank notes precede a Drive file", () => {
  const resume = "https://drive.google.com/file/d/1eztgH0EAOUdWO4WGWdbHiwuTMLICNsII/view?usp=drivesdk";
  const imported = parseInterviewClipboard(`Engineer\tExample\thttps://example.com/jobs/1\tBuild React apps\tReact\t$150k\tApplied\t\t${resume}`);
  expect(imported.mapping[6]).toBe("ignore");
  expect(imported.mapping[8]).toBe("resumeUrl");
  expect(interviewClipboardValues(imported.rows[0], imported.mapping)).toMatchObject({ resumeUrl: resume, company: "Example", title: "Engineer", resumeStack: "React", salaryExpectation: "$150k" });
  expect(() => interviewClipboardValues([{ text: "Applied" }], ["resumeUrl"])).toThrow("needs a web link");
});

it("detects reordered nonadjacent columns from values rather than their positions", () => {
  const cells = ["https://drive.google.com/file/d/resume/view", "Applied", "$160k - $180k", "React", "Senior Engineer", "Orbit Labs", "https://example.com/jobs/123", "https://teams.microsoft.com/l/meetup-join/123"];
  for (let offset = 0; offset < cells.length; offset++) {
    const rotated = [...cells.slice(offset), ...cells.slice(0, offset)];
    const imported = parseInterviewClipboard(rotated.join("\t"));
    const values = interviewClipboardValues(imported.rows[0], imported.mapping);
    expect(values).toMatchObject({ resumeUrl: cells[0], salaryExpectation: cells[2], resumeStack: "React", title: "Senior Engineer", company: "Orbit Labs", jobUrl: cells[6], meetingUrl: cells[7] });
    expect(imported.mapping[rotated.indexOf("Applied")]).toBe("ignore");
  }
});

it("handles skipped columns with plain company names and finds a URL behind a display label", () => {
  const html = '<table><tr><td>$150k</td><td>Engineer</td><td>Applied</td><td>Example</td><td><a href="https://drive.google.com/file/d/123/view">Open resume</a></td></tr></table>';
  const imported = parseInterviewClipboard("", html);
  expect(interviewClipboardValues(imported.rows[0], imported.mapping)).toEqual({ salaryExpectation: "$150k", title: "Engineer", company: "Example", resumeUrl: "https://drive.google.com/file/d/123/view" });
});

it("leaves multiple unlabeled Drive files unmapped and uses explicit resume labels to disambiguate", () => {
  const ambiguous = parseInterviewClipboard("https://drive.google.com/file/d/1/view\thttps://drive.google.com/file/d/2/view\tApplied");
  expect(ambiguous.mapping).toEqual(["ignore", "ignore", "ignore"]);
  const labeled = parseInterviewClipboard("", '<table><tr><td><a href="https://drive.google.com/file/d/1/view">Cover letter</a></td><td><a href="https://drive.google.com/file/d/2/view">Resume</a></td></tr></table>');
  expect(labeled.mapping).toEqual(["ignore", "resumeUrl"]);
});

it("uses content across rows even when the first row has an empty resume cell", () => {
  const imported = parseInterviewClipboard("Engineer\tExample\tApplied\t\nDeveloper\tOther\tApplied\thttps://drive.google.com/file/d/2/view");
  expect(imported.mapping[2]).toBe("ignore");
  expect(imported.mapping[3]).toBe("resumeUrl");
});

it("ignores application statuses in any position and tolerates incomplete URLs", () => {
  const imported = parseInterviewClipboard("Already Applied\tInvalid\thttps://\tReact\t$150k\thttps://drive.google.com/file/d/1/view");
  expect(imported.mapping.slice(0, 3)).toEqual(["ignore", "ignore", "ignore"]);
  expect(imported.mapping[5]).toBe("resumeUrl");
});

it("recognizes every supported field when columns are shuffled and nonadjacent", () => {
  const expected = {
    company: "Orbit Labs", title: "Senior Platform Engineer", resumeStack: "React / Node.js / TypeScript", salaryExpectation: "EUR 95,000 - 110,000 per year",
    jobDescription: "You will build accessible React systems. Requirements: TypeScript and cloud experience.",
    resumeText: "Professional summary\nExperienced engineer building reliable services.\nWork experience\nExample: built React and Node.js systems.\nSkills\nTypeScript, AWS\nEducation\nComputer science degree.",
    jobUrl: "https://example.com/jobs/123", resumeUrl: "https://drive.google.com/file/d/resume/view", meetingUrl: "https://zoom.us/j/123",
    contact: "Jane Doe <jane@example.com>", interviewerTitle: "Engineering Manager", stage: "Technical 2", notes: "Follow up on Monday about the onsite round.",
  };
  const entries = Object.entries(expected);
  for (const order of [entries, [...entries].reverse()]) for (let offset = 0; offset < order.length; offset++) {
    const shifted = [...order.slice(offset), ...order.slice(0, offset)];
    const cells = [...shifted.slice(0, 3).map(([, value]) => value), "Applied", ...shifted.slice(3).map(([, value]) => value)];
    const tsv = cells.map(cell => '"' + cell.replace(/"/g, '""') + '"').join("\t");
    const parsed = parseInterviewClipboard(tsv);
    expect(interviewClipboardValues(parsed.rows[0], parsed.mapping)).toEqual(expected);
  }
});

it("uses inline labels without keeping their prefixes in imported values", () => {
  const parsed = parseInterviewClipboard('Company: Example\tRecruiter: Jane Doe\tInterviewer title: CTO\tSalary: Negotiable\tNotes: Bring portfolio\tJD: Build systems\tStack: Sitecore / Azure\tMeeting link: https://custom.example/room\tJob title: Product owner');
  expect(interviewClipboardValues(parsed.rows[0], parsed.mapping)).toEqual({ company: "Example", contact: "Jane Doe", interviewerTitle: "CTO", salaryExpectation: "Negotiable", notes: "Bring portfolio", jobDescription: "Build systems", resumeStack: "Sitecore / Azure", meetingUrl: "https://custom.example/room", title: "Product owner" });
  expect(parsed.hints.every(hint => hint.includes("label"))).toBe(true);
});

it("uses saved profile stacks and previously used company and job names as context", () => {
  const parsed = parseInterviewClipboard("Acme\tPlatform wizard\tSpecialized backend\tRemote only\t+1 (415) 555-1234", "", { companies: ["Acme"], jobTitles: ["Platform wizard"], stacks: ["Specialized backend"] });
  expect(interviewClipboardValues(parsed.rows[0], parsed.mapping)).toEqual({ company: "Acme", title: "Platform wizard", resumeStack: "Specialized backend", notes: "Remote only", contact: "+1 (415) 555-1234" });
});

it("leaves ambiguous titles and unrecognized text for review rather than assigning from positions", () => {
  const parsed = parseInterviewClipboard("Engineer\tDeveloper\thttps://example.com/jobs/123\tRandom short text\tAnother short text\tApplied");
  expect(parsed.mapping).toEqual(["ignore", "ignore", "jobUrl", "ignore", "ignore", "ignore"]);
  expect(parsed.hints[0]).toContain("Several possible matches");
  expect(parsed.hints[3]).toContain("Not enough context");
});

it("handles alternate column headers, plain salary numbers and resume text separately from stack", () => {
  const parsed = parseInterviewClipboard('Recruiter Name\tPay Range\tTechnologies\tOrganization\tPosition Title\tCV Text\tFeedback\nJane Doe\t60 - 70\tReact\tExample\tCustom title\tMy work history\tWent well');
  expect(interviewClipboardValues(parsed.rows[0], parsed.mapping)).toEqual({ contact: "Jane Doe", salaryExpectation: "60 - 70", resumeStack: "React", company: "Example", title: "Custom title", resumeText: "My work history", notes: "Went well" });
});

it("combines short company/title clues, long JD text and saved stack names regardless of column order", () => {
  const description = "Our team creates reliable products used every day by people around the world. " .repeat(7);
  const parsed = parseInterviewClipboard(`Acme\t${description}\tEst: 140 - 170\tLead Developer\tMy Custom Stack`, "", { stacks: ["My Custom Stack"] });
  expect(interviewClipboardValues(parsed.rows[0], parsed.mapping)).toEqual({ company: "Acme", jobDescription: description.trim(), salaryExpectation: "Est: 140 - 170", title: "Lead Developer", resumeStack: "My Custom Stack" });
  expect(parsed.hints[1]).toContain("Long description");
});

it("keeps salary source prefixes and handles currency, hourly and numeric ranges", () => {
  for (const value of ["JD: $90k - $120k", "Est: $140k - $170k", "JD: 60 - 70", "Estimated: 140000 - 170000", "$80/hour", "GBP 95000", "150000 - 180000", "€95k – €110k"]) {
    const parsed = parseInterviewClipboard(value);
    expect(interviewClipboardValues(parsed.rows[0], parsed.mapping)).toEqual({ salaryExpectation: value });
  }
});

it("keeps job titles containing Lead and distinguishes JD qualifications from resume sections", () => {
  const jd = "Requirements: Education in computer science and experience in React. You will build and maintain our platform for many customers with strong engineering skills and clear communication. Experience with Node.js is required.";
  const parsed = parseInterviewClipboard(`Lead Engineer\t${jd}\tOrbit Labs`);
  expect(interviewClipboardValues(parsed.rows[0], parsed.mapping)).toEqual({ title: "Lead Engineer", jobDescription: jd, company: "Orbit Labs" });
});

it("uses company hyperlink labels and mailto contacts without mistaking their links for job URLs", () => {
  const html = '<table><tr><th>Company</th><th>Contact</th><th>Job Title</th></tr><tr><td><a href="https://orbit.example">Orbit Labs</a></td><td><a href="mailto:jane@example.com">Jane Doe</a></td><td>Engineer</td></tr></table>';
  const parsed = parseInterviewClipboard("", html);
  expect(interviewClipboardValues(parsed.rows[0], parsed.mapping)).toEqual({ company: "Orbit Labs", contact: "Jane Doe <jane@example.com>", title: "Engineer" });
});

it("uses numeric density and plausible pay ranges without requiring prefixes or currency", () => {
  for (const value of ["60 - 70", "140 - 170", "140000 - 170000", "90,000 to 120,000", "90 000 – 120 000", "60.5 - 75.5"]) {
    const parsed = parseInterviewClipboard(value);
    expect(interviewClipboardValues(parsed.rows[0], parsed.mapping)).toEqual({ salaryExpectation: value });
    expect(parsed.hints[0]).toContain("Number-heavy pay range");
  }
});

it("does not confuse dates, IDs, phones or experience ranges with salary", () => {
  for (const value of ["2026-11-03", "11/03/2026", "2026-11", "123456", "3 - 5", "3-5 years experience", "415-555-1234", "+1 (415) 555-1234"]) {
    const parsed = parseInterviewClipboard(value);
    expect(interviewClipboardValues(parsed.rows[0], parsed.mapping).salaryExpectation).toBeUndefined();
  }
  const labeled = parseInterviewClipboard("Salary\tCompany\n150000\tAcme");
  expect(interviewClipboardValues(labeled.rows[0], labeled.mapping).salaryExpectation).toBe("150000");
});

it("accepts provider independent meeting links and preserves context in prompt variables", () => {
  const base = { id: randomUUID(), profileId: randomUUID(), company: "Example", stage: "Intro", startsAt: "2026-11-03T18:00:00Z", duration: 30, outcome: "Scheduled" };
  for (const link of ["https://zoom.us/j/123?pwd=abc", "https://teams.microsoft.com/l/meetup-join/abc", "https://custom.example/room", "zoom.us/j/123", "zoommtg://zoom.us/join?confno=123", "msteams://teams.microsoft.com/l/meetup-join/123"]) {
    const call = callSchema.parse({ ...base, meetingUrl: link, resumeUrl: "https://example.com/resume", salaryExpectation: "$150k" });
    expect(call.meetingUrl).toBe(link);
    expect(meetingLinkTarget(link)).toBe(link.startsWith("zoom.us") ? "https://" + link : link);
    expect(buildInterviewPrompt("{{resumeUrl}} | {{salaryExpectation}} | {{meetingUrl}}", call)).toBe(`https://example.com/resume | $150k | ${link}`);
  }
  expect(() => meetingLinkTarget("javascript:alert(1)")).toThrow();
  expect(callSchema.safeParse({ ...base, meetingUrl: " javascript:alert(1) " }).success).toBe(false);
});
