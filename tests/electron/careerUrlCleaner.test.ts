import { it, expect } from "vitest";
import {
  cleanJobUrl,
  defaultUrlCleanerRules,
} from "../../shared/careerUrlCleaner";
it("removes default tracking fields without breaking retained query delimiters or fragments", () => {
  expect(
    cleanJobUrl(
      "https://example.com/apply/?utm_source=ad&job=42&src=tracker&name=A%20B&job=43#apply",
      defaultUrlCleanerRules,
    ),
  ).toBe("https://example.com/apply?job=42&name=A%20B&job=43#apply");
  expect(
    cleanJobUrl(
      "https://example.com/job?job=42&UTM_CAMPAIGN=x&fbclid=y",
      defaultUrlCleanerRules,
    ),
  ).toBe("https://example.com/job?job=42");
});
it("supports editable rules and wildcards without executing arbitrary regular expressions", () => {
  const rules = {
    parameters: ["custom_*", "a.b", "%3Fmode"],
    removeTrailingSlash: false,
  };
  expect(
    cleanJobUrl(
      "https://example.com/path/?CUSTOM_tag=x&a.b=1&axb=2&%3Fmode=go&keep=utm_source",
      rules,
    ),
  ).toBe("https://example.com/path/?axb=2&keep=utm_source");
  expect(cleanJobUrl("https://example.com/?utm_source=x", rules)).toBe(
    "https://example.com/?utm_source=x",
  );
});
it("leaves invalid, non-web and credential-bearing values unchanged", () => {
  for (const value of [
    "Not available",
    "javascript:alert(1)",
    "https://user:password@example.com/?utm_source=x",
  ])
    expect(cleanJobUrl(value, defaultUrlCleanerRules)).toBe(value);
});
it("handles empty queries, duplicate parameters and malformed escaping without losing job IDs", () => {
  expect(
    cleanJobUrl(
      "https://example.com/path/?utm_source=x&&id=%ZZ&id=2&",
      defaultUrlCleanerRules,
    ),
  ).toBe("https://example.com/path?id=%ZZ&id=2");
  expect(
    cleanJobUrl(
      "https://example.com/path/?utm_x=1#ref=x",
      defaultUrlCleanerRules,
    ),
  ).toBe("https://example.com/path#ref=x");
});
