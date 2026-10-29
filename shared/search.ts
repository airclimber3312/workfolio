/** Literal, case-insensitive AND search; terms may occur in any order or field. */
export function searchTerms(query: string): string[] {
  return [
    ...new Set(query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)),
  ];
}

export function matchesSearch(query: string, fields: (string | undefined)[]) {
  const text = fields.join(" ").toLocaleLowerCase();
  return searchTerms(query).every((term) => text.includes(term));
}
