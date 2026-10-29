export const commonProfileTimezones = [
  ["America/Los_Angeles", "PT - Pacific Time"],
  ["America/Denver", "MT - Mountain Time"],
  ["America/Phoenix", "MST - Arizona (no DST)"],
  ["America/Chicago", "CT - Central Time"],
  ["America/New_York", "ET - Eastern Time"],
  ["America/Anchorage", "AKT - Alaska Time"],
  ["Pacific/Honolulu", "HST - Hawaii Time"],
  ["UTC", "UTC / GMT"],
  ["Europe/London", "UK - London (GMT / BST)"],
  ["Europe/Berlin", "CET - Central European Time"],
  ["Europe/Helsinki", "EET - Eastern European Time"],
  ["Asia/Kolkata", "IST - India Time"],
  ["Asia/Singapore", "SGT - Singapore Time"],
  ["Asia/Tokyo", "JST - Japan Time"],
  ["Australia/Sydney", "AET - Sydney Time"],
  ["Pacific/Auckland", "NZT - New Zealand Time"],
] as const;
const aliases: Record<string, string> = {
  PT: "America/Los_Angeles",
  PST: "America/Los_Angeles",
  PDT: "America/Los_Angeles",
  MT: "America/Denver",
  MST: "America/Phoenix",
  MDT: "America/Denver",
  CT: "America/Chicago",
  CST: "America/Chicago",
  CDT: "America/Chicago",
  ET: "America/New_York",
  EST: "America/New_York",
  EDT: "America/New_York",
  CET: "Europe/Berlin",
  CEST: "Europe/Berlin",
  EET: "Europe/Helsinki",
  EEST: "Europe/Helsinki",
  GMT: "UTC",
  UTC: "UTC",
  UK: "Europe/London",
  BST: "Europe/London",
  IST: "Asia/Kolkata",
  SGT: "Asia/Singapore",
  JST: "Asia/Tokyo",
};
const shortCodes: Record<string, string> = Object.fromEntries(
  commonProfileTimezones.map(([zone, label]) => [label.split(" ")[0], zone]),
);
const descriptiveZones: Record<string, string> = {};
for (const [name, zone] of Object.entries({
  PACIFIC: "America/Los_Angeles",
  MOUNTAIN: "America/Denver",
  CENTRAL: "America/Chicago",
  EASTERN: "America/New_York",
})) {
  for (const suffix of [
    "",
    " TIME",
    " TIMEZONE",
    " TIME ZONE",
    " STANDARD TIME",
    " DAYLIGHT TIME",
  ])
    descriptiveZones[name + suffix] = zone;
}
for (const [zone, label] of commonProfileTimezones)
  descriptiveZones[label.toUpperCase()] = zone;
const validatedZones = new Map<string, string>();
export function normalizeProfileTimezone(value: string) {
  const raw =
    typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  const key = raw.toUpperCase();
  const zone =
    aliases[key] || shortCodes[key] || descriptiveZones[key] || raw || "UTC";
  const cached = validatedZones.get(zone);
  if (cached) return cached;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    validatedZones.set(zone, zone);
    return zone;
  } catch {
    // Legacy/free-text sheet values must never crash date formatting or rendering.
    validatedZones.set(zone, "UTC");
    return "UTC";
  }
}
/** Use the selector's short code in Sheets; retain regional IDs for date calculations. */
export function profileTimezoneForSheet(value: string) {
  if (!value.trim()) return "";
  const zone = normalizeProfileTimezone(value);
  return (
    commonProfileTimezones.find(([id]) => id === zone)?.[1].split(" ")[0] ||
    zone
  );
}
export const otherProfileTimezones: string[] =
  (Intl as any)
    .supportedValuesOf?.("timeZone")
    ?.filter(
      (zone: string) =>
        !commonProfileTimezones.some(([value]) => value === zone),
    ) || [];
