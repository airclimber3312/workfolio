import { it, expect, vi } from "vitest";
vi.mock("electron", () => ({ BrowserWindow: class {}, safeStorage: {} }));
import { randomUUID } from "node:crypto";
import { renderDocument } from "../../electron/features/career/documents";
import { renderMarkdownValue } from "../../electron/features/career/markdown";
import {
  profileSchema,
  applicationSchema,
  generatedSchema,
} from "../../shared/career";
import { resumeJsonContract } from "../../shared/careerJson";
const profile = profileSchema.parse({
  id: randomUUID(),
  name: "A **literal** name",
  createdAt: 1,
  updatedAt: 1,
});
const job = applicationSchema.parse({
  id: randomUUID(),
  profileId: profile.id,
  title: "Engineer",
  company: "Example",
  url: "https://example.com/job",
  date: "2026-10-26",
  createdAt: 1,
  updatedAt: 1,
});

it("renders bold, italic, underline, paragraphs and complete bullet lists", () => {
  const html = renderMarkdownValue(
    "**Bold** and *italic* and <u>underline</u>.\n\n- **First** item\n- *Second* item",
    true,
  );
  expect(html).toContain("<strong>Bold</strong>");
  expect(html).toContain("<em>italic</em>");
  expect(html).toContain("<u>underline</u>");
  expect(html).toContain("<ul>");
  expect(html).toContain("<li><strong>First</strong> item</li>");
  expect(html).toContain("<li><em>Second</em> item</li>");
});

it("keeps local values and generated attribute values literal while rendering body Markdown", () => {
  const template =
    '<html><head><style>.test{color:{{data.color}}}</style></head><body><h1>{{data.name}}</h1><p>{{data.summary}}</p><section>{{data.experience}}</section><a title="prefix > {{data.summary}}" href="{{data.website}}">Website</a></body></html>';
  const data = {
    summary: "**Bold** *Italic* <u>Underline</u>",
    experience: "- First\n- Second",
    website: "https://example.com/a_b?x=1&y=2",
    color: "red",
  };
  const html = renderDocument(
    profile,
    job,
    generatedSchema.parse({ status: "Done", data }),
    "resume",
    template,
  );
  expect(html).toContain("<h1>A **literal** name</h1>");
  expect(html).toContain(
    "<strong>Bold</strong> <em>Italic</em> <u>Underline</u>",
  );
  expect(html).toContain(
    'title="prefix &gt; **Bold** *Italic* &lt;u&gt;Underline&lt;/u&gt;"',
  );
  expect(html).toContain('href="https://example.com/a_b?x=1&amp;y=2"');
  expect(html).toContain(".test{color:red}");
  expect(html).not.toContain("<p><div");
  expect(
    resumeJsonContract(template, "", profile).example.data.website,
  ).toContain("Plain text attribute value");
});

it("escapes raw HTML and removes unsafe Markdown links without expanding inserted template syntax", () => {
  const text =
    '<script>bad()</script>\n\n<img src=x onerror=bad()>\n\n[bad](javascript:alert(1))\n\n<u onclick="bad()">unsafe</u> {{data.name}}';
  const html = renderMarkdownValue(text, true);
  expect(html).not.toMatch(/<(script|img)\b/i);
  expect(html).not.toMatch(/<[^>]+on(?:click|error)=/i);
  expect(html).not.toMatch(/href="javascript:/i);
  expect(html).toContain("{{data.name}}");
});
