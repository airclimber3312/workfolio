export const workbookTabs = ["Overview", "Blacklist", "Links", "Info"] as const;
export function resolveWorkbookTabs(metadata: any): Record<string, string> {
  const titles: string[] = (metadata.sheets || []).map(
      (s: any) => s.properties.title,
    ),
    result: Record<string, string> = {};
  for (const tab of [...workbookTabs, "Links - old"]) {
    const aliases =
      tab === "Links"
        ? ["Links", "Logs"]
        : tab === "Links - old"
          ? ["Links - old", "Logs - old"]
          : [tab];
    for (const alias of aliases) {
      const exact = titles.find(
        (title) => title.toLowerCase() === alias.toLowerCase(),
      );
      const matches = titles.filter(
        (title) =>
          title.toLowerCase().endsWith(" - " + alias.toLowerCase()) ||
          title.toLowerCase().endsWith(" \u2013 " + alias.toLowerCase()) ||
          title.toLowerCase().endsWith(" \u2014 " + alias.toLowerCase()),
      );
      if (exact) {
        result[tab] = exact;
        break;
      }
      if (matches.length === 1) {
        result[tab] = matches[0];
        break;
      }
      if (matches.length > 1)
        throw new Error(
          "Multiple " +
            tab +
            " tabs found. Keep one matching tab per profile spreadsheet.",
        );
    }
  }
  return result;
}
export const quotedTab = (title: string) =>
  "'" + title.replace(/'/g, "''") + "'";
