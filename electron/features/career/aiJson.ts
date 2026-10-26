/** Trim provider prose from the first opening brace through the last closing brace. */
export function parseAiObject(content: unknown): Record<string, any> {
  if (typeof content !== "string") throw new Error("Expected JSON text");
  const text = content.trim();
  const object = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Expected a JSON object");
    return value as Record<string, any>;
  };
  const start = text.indexOf("{"),
    end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("Expected a JSON object");
  return object(JSON.parse(text.slice(start, end + 1)));
}
