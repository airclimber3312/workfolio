import type { CareerImportMatch, CareerProfile } from "./career";
export function importResultMessage(
  result: {
    imported: number;
    skipped: number;
    duplicates?: CareerImportMatch[];
  },
  profiles: (Pick<CareerProfile, "id" | "name" | "preferredName"> & {
    label?: string;
  })[],
) {
  const main = result.imported
    ? `${result.imported} job${result.imported === 1 ? "" : "s"} added to Google Sheets.`
    : result.skipped
      ? "No new jobs added: the copied links already exist in Google Sheets."
      : "No job rows found in the copied content.";
  const details = (result.duplicates || []).slice(0, 5).map((match) => {
    const p = profiles.find((p) => p.id === match.profileId);
    return `${p?.label || p?.preferredName || p?.name || "Profile"}: ${match.url} already exists in ${match.sheetTab}, ${match.date || "date not set"}, row ${match.sheetRow}.`;
  });
  return [
    main,
    result.imported && result.skipped
      ? `${result.skipped} existing link${result.skipped === 1 ? "" : "s"} skipped.`
      : "",
    ...details,
  ]
    .filter(Boolean)
    .join("\n");
}
