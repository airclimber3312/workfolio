import { importedBirthday } from "../../../shared/careerIdentity";
import { readConfiguredInfo, getProfileFields } from "../../../shared/careerProfileFields";
import type { CareerProfile } from "../../../shared/career";
import type { CareerRepository } from "./repository";
import { importLogRows, parseBlacklistRows } from "./tabular";
const key = (s: unknown) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
export function importSheetTables(
  repo: CareerRepository,
  p: CareerProfile,
  logs: unknown[][],
  blacklist: unknown[][],
  info: unknown[][],
  excluded: Set<string> = new Set(),
) {
  const apps = logs.some((r) => r.some((c) => key(c) === "jobtitle"))
    ? importLogRows(p.id, logs, repo.applications(p.id), { excluded })
    : [];
  const { blacklist: blocks, allowedStacks: stacks } =
    parseBlacklistRows(blacklist);
  const fields: Record<string, keyof CareerProfile> = {
      summary: "summary",
      experience: "experience",
      workexperience: "experience",
      skills: "skills",
      name: "name",
      preferredname: "preferredName",
      email: "email",
      phone: "phone",
      currentcompany: "currentCompany",
      streetaddress: "street",
      city: "city",
      state: "state",
      county: "county",
      country: "country",
      postalcode: "postalCode",
      linkedinprofile: "linkedin",
      githublink: "github",
      school: "education",
      timezone: "timezone",
      techstack: "skills",
      degree: "degree",
      discipline: "discipline",
      educationdate: "educationDates",
      noticeperiod: "noticePeriod",
      ssnlast4: "ssnLast4",
      ssn: "ssnLast4",
      bidprompt: "bidPrompt",
      ethnicity: "ethnicity",
      sex: "sex",
      transgender: "transgender",
      sexualorientation: "sexualOrientation",
      veteranstatus: "veteranStatus",
      veteran: "veteranStatus",
      disability: "disability",
      citizenship: "citizenship",
      citizenshipstatus: "citizenship",
      workauthorization: "citizenship",
      citystate: "city",
    },
    patch: Record<string, unknown> = {};
  for (const row of info) {
    const field = fields[key(row[0])];
    const definition=getProfileFields(p).find(f=>f.key===(field==="ssnLast4"?"ssn":field));
    if (
      field &&
      (!definition||definition.sync) &&
      row.length > 1 &&
      (row[1] !== "" || !["name", "ethnicity", "citizenship", "timezone", "transgender", "sexualOrientation", "veteranStatus"].includes(field))
    )
      patch[field] =
        field === "skills"
          ? String(row[1])
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : String(row[1]);
  }
  if (typeof patch.city === "string" && patch.city.includes(",")) {
    const parts = patch.city.split(",");
    patch.city = parts[0].trim();
    patch.state = parts.slice(1).join(",").trim();
  }
  for (const row of info) {
    if (key(row[0]) === "salaryrange") {
      const values =
        String(row[1] || "").match(/\d[\d,]*(?:\.\d+)?\s*k?/gi) || [];
      const amount = (value: string) =>
        Number(value.replace(/[,k\s]/gi, "")) * (/k/i.test(value) ? 1000 : 1);
      if (values.length >= 2) {
        patch.salaryMin = amount(values[0]!);
        patch.salaryMax = amount(values[1]!);
      }
    }
  }
  const privateRows = Object.fromEntries(
    info.map((row) => [key(row[0]), String(row[1] ?? "")]),
  );
  const previousPrivate = repo.privateProfile(p.id);
  const privatePatch = {
    ...("dob" in privateRows
      ? { dob: importedBirthday(previousPrivate.dob, privateRows.dob) }
      : {}),
    ...("password" in privateRows
      ? { applicationPassword: privateRows.password }
      : {}),
    ...(patch.ssnLast4 !== undefined &&
    (String(patch.ssnLast4).replace(/\D/g, "").length > 4 ||
      !previousPrivate.ssn)
      ? { ssn: String(patch.ssnLast4) }
      : {}),
  };
  const privateData = Object.keys(privatePatch).length
    ? { ...repo.privateProfile(p.id), ...privatePatch }
    : undefined;
  const configured=p.fieldDefinitions?readConfiguredInfo(p,previousPrivate,info):undefined;
  if (typeof patch.ssnLast4 === "string")
    patch.ssnLast4 = patch.ssnLast4.replace(/\D/g, "").slice(-4);
  const saveProfile = repo.prepareProfileSave(
    {
      ...p,
      ...patch,
      ...(configured?configured.profile:{}),
      blacklist: [
        ...blocks.filter(
          (block) => !("scope" in block) || block.scope !== "temporary",
        ),
        ...p.blacklist.filter((block) => block.scope === "temporary"),
      ],
      allowedStacks: stacks,
      stacksConfigured: true,
      resumeTypes: stacks,
      lastSynced: Date.now(),
      syncError: "",
    },
    configured?.secret||privateData,
  );
  const existingApps = excluded.size ? repo.applications(p.id) : [];
  repo.db.transaction(() => {
    for (const existing of existingApps)
      if (excluded.has(existing.url))
        repo.saveApplication({
          ...existing,
          excluded: true,
          validity: "Invalid",
          validityReason: "Excluded red/struck-through application link.",
        });
    for (const a of apps) repo.saveApplication(a);
    saveProfile();
  });

  return apps;
}
