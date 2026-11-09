export const normalizeWorkAuthorization = (value: string) =>
  !value.trim() || /^(citizen|ctizen)$/i.test(value.trim()) ? "US Citizen" : value.trim();

export const ssnLastFour = (value: string) =>
  value.replace(/\D/g, "").slice(-4);
export function birthdayMonthDay(value: string) {
  const iso = /^\d{4}-(\d{2})-(\d{2})$/.exec(value);
  if (iso) return iso[1] + "/" + iso[2];
  const parts = /^(\d{1,2})[/-](\d{1,2})(?:[/-]\d{2,4})?$/.exec(value.trim());
  return parts
    ? parts[1].padStart(2, "0") + "/" + parts[2].padStart(2, "0")
    : "";
}
export function birthdayDateInput(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  return parts
    ? parts[3] +
        "-" +
        parts[1].padStart(2, "0") +
        "-" +
        parts[2].padStart(2, "0")
    : "";
}
/** A month/day Sheet cell must not erase the locally stored birth year. */
export function importedBirthday(current: string, incoming: string) {
  return (
    birthdayDateInput(incoming) ||
    (birthdayDateInput(current) ? current : incoming)
  );
}

export function birthdayForSheet(
  value: string,
  format: "month-day" | "full" = "month-day",
) {
  if (format === "full") return birthdayDateInput(value) || value;
  return birthdayMonthDay(value);
}
