/** Ignore case and surrounding whitespace, preserving internal spaces and punctuation. */
export function uniqueCompanies(values: string[]) {
  const seen = new Set<string>();
  return values.flatMap((value) => {
    const name = value.trim(),
      key = name.toLowerCase();
    if (!name || seen.has(key)) return [];
    seen.add(key);
    return [name];
  });
}
