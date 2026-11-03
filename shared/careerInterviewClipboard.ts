import { Parser } from "htmlparser2";
import { applyStatuses, defaultResumeTypes } from "./career";

export const interviewImportFields = {
  ignore: "Skip", title: "Job title", company: "Company", jobUrl: "Job link",
  jobDescription: "Job description", resumeUrl: "Resume link URL", resumeStack: "Resume stack", salaryExpectation: "Salary expectation",
  meetingUrl: "Meeting link", contact: "Interviewer / contact", interviewerTitle: "Interviewer title",
  stage: "Interview stage", notes: "Notes", resumeText: "Resume text",
} as const;
export type InterviewImportField = keyof typeof interviewImportFields;
export interface InterviewClipboardCell { text: string; url?: string }
export interface InterviewClipboardRows { rows: InterviewClipboardCell[][]; headers: string[]; mapping: InterviewImportField[]; hints: string[] }
export interface InterviewClipboardContext { stacks?: string[]; companies?: string[]; jobTitles?: string[] }

function tsvRows(text: string): InterviewClipboardCell[][] {
  const rows: InterviewClipboardCell[][] = []; let row: InterviewClipboardCell[] = [], cell = "", quoted = false;
  const pushCell = () => { row.push({ text: cell.trim() }); cell = ""; };
  const pushRow = () => { pushCell(); rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && (quoted || !cell)) {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted;
    } else if (!quoted && c === "\t") pushCell();
    else if (!quoted && (c === "\n" || c === "\r")) { if (c === "\r" && text[i + 1] === "\n") i++; pushRow(); }
    else cell += c;
  }
  if (cell || row.length) pushRow();
  return rows;
}

function htmlRows(html: string): InterviewClipboardCell[][] {
  const rows: InterviewClipboardCell[][] = []; let row: InterviewClipboardCell[] | undefined, cell: InterviewClipboardCell | undefined;
  let tableDepth = 0, ignored = 0;
  const parser = new Parser({
    onopentag(name, attrs) {
      if (["script", "style"].includes(name)) ignored++;
      if (name === "table") tableDepth++;
      if (tableDepth !== 1) return;
      if (name === "tr") row = [];
      if ((name === "td" || name === "th") && row) cell = { text: "" };
      if (name === "a" && cell && !cell.url && /^(?:https?:\/\/|zoommtg:|msteams:|mailto:|tel:)/i.test(attrs.href || "")) cell.url = attrs.href;
      if (cell && ["br", "p", "div"].includes(name) && cell.text && !cell.text.endsWith("\n")) cell.text += "\n";
    },
    ontext(text) { if (cell && !ignored) cell.text += text; },
    onclosetag(name) {
      if (["script", "style"].includes(name)) ignored = Math.max(0, ignored - 1);
      if (tableDepth === 1) {
        if ((name === "td" || name === "th") && cell) { cell.text = cell.text.trim(); row?.push(cell); cell = undefined; }
        if (name === "tr" && row) { rows.push(row); row = undefined; }
      }
      if (name === "table") tableDepth--;
    },
  }, { decodeEntities: true });
  parser.write(html); parser.end(); return rows;
}

const aliases: Record<string, InterviewImportField> = {
  jobtitle: "title", title: "title", position: "title", role: "title",
  companyname: "company", company: "company", employer: "company",
  joblink: "jobUrl", joblinks: "jobUrl", joburl: "jobUrl", applicationlink: "jobUrl", applicationurl: "jobUrl",
  jobdescription: "jobDescription", jd: "jobDescription", description: "jobDescription",
  resumelink: "resumeUrl", resumeurl: "resumeUrl", resumelinkurl: "resumeUrl", resumetext: "resumeText", resumecontent: "resumeText",
  resume: "resumeStack", resumetype: "resumeStack", resumestack: "resumeStack", stack: "resumeStack", techstack: "resumeStack",
  salary: "salaryExpectation", salaryexpectation: "salaryExpectation", salaryrange: "salaryExpectation", compensation: "salaryExpectation",
  meetinglink: "meetingUrl", meetingurl: "meetingUrl", interviewlink: "meetingUrl", zoomlink: "meetingUrl", teamslink: "meetingUrl",
  interviewer: "contact", interviewername: "contact", contact: "contact", interviewertitle: "interviewerTitle",
  stage: "stage", interviewstage: "stage", round: "stage", comment: "notes", comments: "notes", notes: "notes",
  positiontitle: "title", jobrole: "title", organization: "company", organisation: "company", employername: "company",
  tech: "resumeStack", technologies: "resumeStack", technology: "resumeStack", annualsalary: "salaryExpectation", expectedsalary: "salaryExpectation", pay: "salaryExpectation", payrange: "salaryExpectation",
  recruiter: "contact", recruitername: "contact", contactname: "contact", contactemail: "contact", intervieweremail: "contact", email: "contact", phone: "contact",
  contacttitle: "interviewerTitle", recruitertitle: "interviewerTitle", meeting: "meetingUrl", interviewurl: "meetingUrl", videolink: "meetingUrl", calllink: "meetingUrl",
  feedback: "notes", interviewnotes: "notes", preparationnotes: "notes", candidateexperience: "resumeText", cvtext: "resumeText",
};
const headerField = (value: string) => aliases[value.toLowerCase().replace(/[^a-z]/g, "")];
function labeledCell(cell: InterviewClipboardCell) {
  const match = /^\s*([^:\n]{2,40}):\s*([\s\S]+)$/.exec(cell.text);
  const field = match && headerField(match[1]);
  if (field === "jobDescription" && /^jd$/i.test(match![1]) && salary(match![2])) return;
  return field ? { field, cell: { ...cell, text: match![2].trim() } } : undefined;
}
function webUrl(cell?: InterviewClipboardCell) {
  if (!cell) return;
  const value = cell.url || cell.text;
  try { const url = new URL(/^www\./i.test(value) ? "https://" + value : value); if (["http:", "https:"].includes(url.protocol) && url.hostname.includes(".")) return url; } catch { /* Incomplete URLs remain unmapped. */ }
}
const isUrl = (cell?: InterviewClipboardCell) => !!webUrl(cell);
const date = (value: string) => /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})$/.test(value);
const applicationStatuses = new Set(applyStatuses.map(value => value.toLowerCase()));
const status = (value: string) => applicationStatuses.has(value.trim().toLowerCase()) || /^(?:not yet applied|pending|done|in progress|rejected|failed|passed|cancelled|withdrawn|submitted|shortlisted|interviewing|offer received|not valid|generating|ready)$/i.test(value.trim());
function numericPayRange(value: string) {
  const text = value.trim();
  if (date(text) || /^\d{4}[-/]\d{1,2}$/.test(text)) return false;
  const range = /^(\d[\d ,]*(?:\.\d+)?)\s*(?:[-\u2013\u2014]|to)\s*(\d[\d ,]*(?:\.\d+)?)$/i.exec(text);
  if (!range) return false;
  const first = Number(range[1].replace(/[ ,]/g, "")), last = Number(range[2].replace(/[ ,]/g, ""));
  const digits = (text.match(/\d/g) || []).length, letters = (text.match(/\p{L}/gu) || []).length;
  return first >= 10 && last >= first && last <= 5_000_000 && digits / (digits + letters) >= .6;
}
function salary(value: string) {
  if (value.length >= 150 || !/\d/.test(value) || date(value)) return false;
  if (numericPayRange(value)) return true;
  return /(?:[$\u20ac\u00a3\u00a5]\s*\d|\d+(?:\.\d+)?\s*[kK]\b|\b(?:USD|CAD|EUR|GBP|AUD|JPY)\s*\d|\d.*(?:hourly|per hour|\/\s*h(?:ou)?r\b|per year|annually)|^(?:JD|Est(?:imated)?|Manual|Salary|Expected|Compensation|Hourly)\s*:\s*\d)/i.test(value);
}
const stack = (value: string) => /^(?:\.?net|c#|c\+\+|golang|go|java|python|react(?:\.js)?|angular|node(?:\.js)?|javascript|typescript|devops|data|ai|ml|mobile|php|ruby|rust|scala|swift|kotlin|vue(?:\.js)?|full\s*stack|front\s*end|back\s*end)(?:\s*[,/+&|]\s*(?:\.?net|c#|c\+\+|golang|go|java|python|react(?:\.js)?|angular|node(?:\.js)?|javascript|typescript|devops|data|ai|ml|mobile|php|ruby|rust|scala|swift|kotlin|vue(?:\.js)?))*$/i.test(value.trim());
const jobRole = (value: string) => value.length < 200 && !/\n|^(?:we |you |the role |requirements|responsibilities|build |develop |implement |maintain )/i.test(value) && /\b(?:engineer|developer|dev|architect|designer|analyst|scientist|manager|consultant|specialist|director|administrator|sdet|cto|qa|product owner|scrum master|account executive)\b/i.test(value);
const resumeDocument = (value: string) => value.length > 100 && [...value.matchAll(/(?:^|\n)\s*(?:professional summary|work experience|employment history|education|skills)\s*(?::|\n|$)/gi)].length >= 2 && /\b(?:professional summary|work experience|employment history)\b/i.test(value);

/** Contents outrank layout hints. Ambiguous URLs stay unmapped rather than becoming a false resume. */
function inferMapping(rows: InterviewClipboardCell[][], headers: string[], width: number, context: InterviewClipboardContext) {
  const scores = Array.from({ length: width }, () => new Map<InterviewImportField, number>());
  const reasons = scores.map(() => new Map<InterviewImportField, string>());
  const rawSamples = scores.map((_, i) => rows.map(row => row[i]).filter(cell => cell && (cell.text || cell.url)).slice(0, 20));
  const samples = rawSamples.map(cells => cells.map(cell => labeledCell(cell)?.cell || cell));
  const offer = (i: number, field: InterviewImportField, score: number, reason = "Detected from contents") => {
    if (i < width && score > (scores[i].get(field) || 0)) { scores[i].set(field, score); reasons[i].set(field, reason); }
  };
  const compatible = (field: InterviewImportField, cells: InterviewClipboardCell[]) => cells.length > 0 && cells.every(cell => {
    if (status(cell.text) && !cell.url) return false;
    if (field === "resumeUrl" || field === "jobUrl") return isUrl(cell);
    if (field === "salaryExpectation") return salary(cell.text) || /^(?:\d[\d,.]*(?:\s*[-\u2013\u2014]\s*\d[\d,.]*)?|negotiable|competitive|doe|market rate)(?:\s.*)?$/i.test(cell.text);
    if (["title", "company", "resumeStack"].includes(field)) return (!isUrl(cell) || !!cell.url && !isUrl({ text: cell.text })) && !date(cell.text) && !/^\d+$/.test(cell.text) && !salary(cell.text) && cell.text.length <= 500;
    return true;
  });
  headers.forEach((header, i) => { const field = headerField(header); if (field && compatible(field, samples[i])) offer(i, field, 200, "Matched column header"); });
  rawSamples.forEach((cells, i) => {
    const labeled = cells.map(labeledCell);
    if (labeled.length && labeled.every(value => value && value.field === labeled[0]!.field)) {
      const field = labeled[0]!.field;
      if (compatible(field, samples[i])) offer(i, field, 180, "Matched field label in cell");
    }
  });
  const normalized = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}+#.]/gu, "");
  const knownStacks = new Set([...defaultResumeTypes, "AWS", "Azure", "Kubernetes", "Docker", "Terraform", "SQL", "PostgreSQL", "MySQL", "iOS", "Android", "Flutter", "Svelte", "Next.js", "Express", "Spring", "Spring Boot", "Django", "FastAPI", "Laravel", "Salesforce", "Sitecore", "C++", "C#", "HTML", "CSS", ...(context.stacks || [])].filter(value => !status(value)).map(normalized));
  const knownCompanies = new Set((context.companies || []).map(normalized));
  const knownTitles = new Set((context.jobTitles || []).map(normalized));
  const isStack = (value: string) => stack(value) || knownStacks.has(normalized(value)) || value.length < 150 && value.split(/[,/|;&]+/).length > 1 && value.split(/[,/|;&]+/).every(part => knownStacks.has(normalized(part.trim().replace(/\s+\d+(?:\.\d+)*$/, ""))));
  samples.forEach((cells, i) => {
    if (!cells.length || cells.every(cell => !cell.url && (status(cell.text) || date(cell.text) || /^\d+$/.test(cell.text) && ![...scores[i].values()].some(score => score >= 180)))) { scores[i].clear(); return; }
    if (cells.every(cell => /^(?:zoommtg|zoomus|msteams|ms-teams|webex|wbx):/i.test(cell.url || cell.text))) { scores[i].clear(); offer(i, "meetingUrl", 110); }
    else if (cells.every(isUrl)) {
      // URL columns are never allowed to inherit text-field guesses.
      for (const field of scores[i].keys()) if (!["jobUrl", "resumeUrl", "meetingUrl"].includes(field) && !((scores[i].get(field) || 0) >= 180 && cells.every(cell => cell.url && !isUrl({ text: cell.text })))) scores[i].delete(field);
      const labels = cells.map(cell => cell.text === (cell.url || cell.text) ? "" : cell.text).join(" ");
      const urls = cells.map(cell => webUrl(cell)!);
      const cover = /cover(?:\s|_|-)*letter|\bcover\b/i.test(labels + " " + urls.map(url => url.pathname).join(" "));
      const resume = !cover && /\bresume\b|\bcv\b/i.test(labels + " " + urls.map(url => url.pathname).join(" "));
      if (/\b(?:join|meeting|interview|video call|call link)\b/i.test(labels) || urls.every(url => /(^|\.)(zoom\.us|teams\.microsoft\.com|teams\.live\.com|meet\.google\.com|webex\.com|whereby\.com|around\.co|chime\.aws|app\.googlemeet\.com)$/.test(url.hostname))) offer(i, "meetingUrl", 110);
      else if (resume) offer(i, "resumeUrl", 110);
      else if (!cover && urls.every(url => /^(?:drive|docs)\.google\.com$/.test(url.hostname) && !/^\/(?:spreadsheets|presentation|forms)\//.test(url.pathname))) offer(i, "resumeUrl", 80);
      else if (!cover && urls.every(url => /\/jobs?\b|\/careers?\b|\/positions?\b/i.test(url.pathname) || /(^|\.)(?:greenhouse\.io|lever\.co|workdayjobs\.com|jobvite\.com|icims\.com)$/.test(url.hostname))) offer(i, "jobUrl", 90);
      else if (!cover && !urls.some(url => /(^|\.)(linkedin\.com|github\.com|docs\.google\.com|drive\.google\.com)$/.test(url.hostname))) offer(i, "jobUrl", 30, "Possible job URL—check mapping");
    } else if (cells.every(cell => !isUrl(cell))) {
      if (cells.every(cell => salary(cell.text))) offer(i, "salaryExpectation", cells.every(cell => numericPayRange(cell.text)) ? 75 : 100, cells.every(cell => numericPayRange(cell.text)) ? "Number-heavy pay range—check salary mapping" : "Recognized currency, pay amount, or pay units");
      else if (cells.every(cell => isStack(cell.text))) offer(i, "resumeStack", 100, "Recognized resume / technology stack");
      else if (cells.every(cell => /^(?:mailto|tel):/i.test(cell.url || "") || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cell.text) || /\b[^\s@]+@[^\s@]+\.[^\s@]+\b/.test(cell.text) && cell.text.length < 150 || /^\+?[\d(][\d\s().-]{7,24}(?:\s*(?:ext\.?|x)\s*\d+)?$/i.test(cell.text))) offer(i, "contact", 110, "Recognized email or phone contact");
      else if (cells.every(cell => /^(?:intro|recruiter|hr|assessment|technical|tech|system design|hiring manager|final|reference|offer)(?:\s+(?:round\s*)?\d+)?$/i.test(cell.text))) offer(i, "stage", 90);
      else if (cells.every(cell => resumeDocument(cell.text))) offer(i, "resumeText", 100, "Recognized resume sections");
      else if (cells.every(cell => knownCompanies.has(normalized(cell.text)) || /\b(?:inc\.?|llc|ltd\.?|corp\.?|corporation|technologies|solutions|recruitment|labs|limited|gmbh|group)\s*$/i.test(cell.text) && cell.text.length < 200)) offer(i, "company", 100, "Recognized company name");
      else if (cells.every(cell => knownTitles.has(normalized(cell.text)) || jobRole(cell.text))) offer(i, "title", 80, "Recognized job role in short text");
      else if (cells.every(cell => /\b(?:responsibilities|qualifications|requirements|we are (?:looking|seeking)|you will|the role|job description)\b/i.test(cell.text) || /^(?:build|develop|design|maintain|lead|implement|manage)\s.{3,}/i.test(cell.text))) offer(i, "jobDescription", 90, "Recognized job responsibilities / requirements");
      else if (cells.every(cell => /^(?:notes?|feedback|remote(?: only)?|on[- ]?site(?: only)?|hybrid|follow[- ]?up|reschedule|prepare|bring|asked|discussed|waiting|awaiting|call notes)\b/i.test(cell.text) || /\b(?:days? (?:onsite|on-site|in office)|no sponsorship|visa sponsorship|relocation required)\b/i.test(cell.text))) offer(i, "notes", 85, "Recognized interview notes / work arrangements");
      else if (cells.every(cell => cell.text.length > 350 && cell.text.split(/\s+/).length > 45)) offer(i, "jobDescription", 55, "Long description text—check JD mapping");
      if (cells.every(cell => /^\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+){1,3}\s*\((?:recruiter|hr|interviewer|hiring manager)\)$/u.test(cell.text))) offer(i, "contact", 120, "Recognized named interviewer");
    }
  });
  // A role alongside a separate job title and contact is likely the interviewer's title.
  samples.forEach((cells, i) => {
    if ((scores[i].get("title") || 0) < 120 && cells.length && cells.every(cell => /^(?:senior |lead |principal |staff |vp of |head of |director of )?(?:technical recruiter|recruiter|engineering manager|engineering|talent acquisition|human resources|hr manager|hiring manager|cto)$/i.test(cell.text)) && scores.some((score, index) => index !== i && score.has("contact")) && scores.some((score, index) => index !== i && score.has("title"))) { offer(i, "interviewerTitle", 120, "Recognized interviewer role beside contact and job title"); scores[i].delete("title"); }
  });
  if (!headers.length && scores.some(score => score.has("title")) && scores.some(score => score.has("jobUrl") || score.has("resumeUrl") || score.has("salaryExpectation")) && !scores.some(score => score.has("company"))) {
    const companies = samples.map((cells, i) => ({ cells, i })).filter(({ cells, i }) => !scores[i].size && compatible("company", cells) && cells.every(cell => cell.text.length < 100 && !/\([^)]*\d|\b(?:intro|hr|tech)\(/i.test(cell.text)));
    if (companies.length === 1) offer(companies[0].i, "company", 40, "Possible company from remaining text—check mapping");
  }
  const mapping: InterviewImportField[] = Array(width).fill("ignore");
  const used = new Set<number>();
  const candidates = Object.keys(interviewImportFields).filter(field => field !== "ignore").flatMap(field => {
    const ranked = scores.map((scores, i) => ({ i, field: field as InterviewImportField, score: scores.get(field as InterviewImportField) || 0 })).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
    // Multiple unlabeled Drive files could be resume and cover letter. Ask through the mapping preview.
    if (ranked.length > 1 && ranked[0].score === ranked[1].score) return [];
    return ranked;
  }).sort((a, b) => b.score - a.score);
  const assigned = new Set<InterviewImportField>();
  for (const candidate of candidates) if (!used.has(candidate.i) && !assigned.has(candidate.field)) { mapping[candidate.i] = candidate.field; used.add(candidate.i); assigned.add(candidate.field); }
  const hints = mapping.map((field, i) => field !== "ignore" ? reasons[i].get(field) || "Detected from contents" : !samples[i].length ? "Empty column" : samples[i].every(cell => status(cell.text) || date(cell.text) || /^\d+$/.test(cell.text)) ? "Application status, date, or row number—skipped" : scores[i].size ? "Several possible matches—choose the correct field" : "Not enough context—choose a field if needed");
  return { mapping, hints };
}

export function parseInterviewClipboard(text: string, html = "", context: InterviewClipboardContext = {}): InterviewClipboardRows {
  if (text.length + html.length > 2_000_000) throw new Error("Copy a smaller range (up to 2 MB).");
  let rows = (html ? htmlRows(html) : []);
  if (!rows.length) rows = tsvRows(text);
  rows = rows.filter(row => row.some(cell => cell.text || cell.url));
  if (!rows.length) throw new Error("Copy a sheet row first, then paste it here.");
  if (rows.length > 101 || rows.some(row => row.length > 100)) throw new Error("Copy up to 100 rows and 100 columns at a time.");
  const first = rows[0], hasHeaders = first.filter(cell => headerField(cell.text)).length >= 2;
  const headers = hasHeaders ? rows.shift()!.map(cell => cell.text) : [];
  if (!rows.length) throw new Error("Only column headers were copied. Include a data row too.");
  const width = Math.max(...rows.map(row => row.length), headers.length);
  const { mapping, hints } = inferMapping(rows, headers, width, context);
  return { rows, headers, mapping, hints };
}

export function interviewClipboardValues(row: InterviewClipboardCell[], mapping: InterviewImportField[]) {
  const values: Partial<Record<Exclude<InterviewImportField, "ignore">, string>> = {};
  mapping.forEach((field, i) => {
    if (field === "ignore" || !row[i]) return;
    const labeled = labeledCell(row[i]);
    const cell = labeled?.field === field ? labeled.cell : row[i];
    let value = (/Url$/.test(field) ? cell.url || cell.text : cell.text).trim();
    if (field === "contact" && /^(?:mailto|tel):/i.test(cell.url || "")) {
      const target = cell.url!.replace(/^(?:mailto|tel):/i, "").split("?")[0];
      value = cell.text && cell.text !== target ? `${cell.text} <${target}>` : target;
    }
    if (field === "jobUrl" && /^www\./i.test(value)) value = "https://" + value;
    if (value && ["jobUrl", "resumeUrl"].includes(field)) {
      try { const url = new URL(/^www\./i.test(value) ? "https://" + value : value); if (!["http:", "https:"].includes(url.protocol)) throw new Error(); }
      catch { throw new Error(`${interviewImportFields[field]} needs a web link. Change this column to Skip or choose the correct URL column.`); }
    }
    const limit = ["jobDescription", "resumeText"].includes(field) ? 100000 : field === "notes" ? 10000 : /Url$/.test(field) ? 4000 : field === "salaryExpectation" ? 1000 : field === "stage" ? 100 : 500;
    if (value.length > limit) throw new Error(`${interviewImportFields[field]} is too long (maximum ${limit.toLocaleString()} characters).`);
    if (value) values[field] = value;
  });
  return values;
}
