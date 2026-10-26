import { it, expect } from "vitest";
import { parseAiObject } from "../../electron/features/career/aiJson";

it("extracts the complete object from prose, fences and source citations", () => {
  const object = {
    status: "Done",
    data: {
      summary: 'Text with {braces}, a literal } and an escaped quote " here.',
    },
  };
  const json = JSON.stringify(object);
  for (const text of [
    json,
    "Here is the result:\n" + json + "\nDone.",
    "Unnecessary closing brace } before the result: " + json + " trailing { text",
    "[" + json + "]",
    "Analysis.\n```json\n" +
      json +
      "\n```\nLearn more: [source](https://example.com)",
  ])
    expect(parseAiObject(text)).toEqual(object);
});

it("validates the trimmed text without repairing malformed JSON or combining objects", () => {
  for (const text of [
    '{"status":"Done"} {"status":"Not Valid"}',
    'before {"status":"Done","data":{',
    '{"status":"Done",}',
    "null",
    "plain prose",
    "{unquoted:1}",
  ])
    expect(() => parseAiObject(text)).toThrow();
});
