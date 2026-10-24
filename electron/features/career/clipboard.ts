import { Parser } from "htmlparser2";
function red(style: string) {
  const matches = [
    ...style.matchAll(
      /(?:color|background(?:-color)?|bgcolor)\s*[:=]\s*([^;"}]+)/gi,
    ),
  ];
  return matches.some((m) => {
    const v = m[1].trim();
    if (/^red\b/i.test(v)) return true;
    let rgb: number[] | undefined;
    const hex = v.match(/^#([a-f\d]{6}|[a-f\d]{3})\b/i);
    if (hex) {
      const s =
        hex[1].length === 3
          ? hex[1]
              .split("")
              .map((x) => x + x)
              .join("")
          : hex[1];
      rgb = [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
    } else {
      const n = v.match(/rgba?\(\s*(\d+)[, ]+\s*(\d+)[, ]+\s*(\d+)/);
      if (n) rgb = n.slice(1).map(Number);
    }
    return rgb && rgb[0] > 150 && rgb[0] > rgb[1] + 25 && rgb[0] > rgb[2] + 25;
  });
}
export function excludedClipboardLinks(html: string) {
  const excluded = new Set<string>(),
    classes = new Map<string, string>();
  for (const match of html.matchAll(/\.([\w-]+)\s*\{([^}]+)\}/g))
    classes.set(match[1], match[2]);
  let cells: { text: string; links: string[]; excluded: boolean }[] = [],
    cell: (typeof cells)[number] | undefined;
  const stack: { bad: boolean }[] = [];
  const parser = new Parser({
    onopentag(name, attributes) {
      const style =
        (attributes.style || "") +
        ";" +
        (attributes.class || "")
          .split(/\s+/)
          .map((x) => classes.get(x) || "")
          .join(";") +
        ";bgcolor:" +
        attributes.bgcolor;
      const bad =
        !!stack.at(-1)?.bad ||
        red(style) ||
        /line-through/i.test(style) ||
        ["s", "strike", "del"].includes(name);
      stack.push({ bad });
      if (name === "tr") cells = [];
      if (name === "td" || name === "th") {
        cell = { text: "", links: [], excluded: bad };
        cells.push(cell);
      }
      if (cell) {
        cell.excluded ||= bad;
        if (name === "a" && attributes.href) cell.links.push(attributes.href);
      }
    },
    ontext(text) {
      if (cell) cell.text += text;
    },
    onclosetag(name) {
      if (name === "td" || name === "th") cell = undefined;
      if (name === "tr") {
        const link = cells[cells.length === 1 ? 0 : 4];
        if (link?.excluded) {
          for (const url of [
            ...link.links,
            ...(link.text.match(/https:\/\/[^\s]+/g) || []),
          ])
            excluded.add(url.trim());
        }
      }
      stack.pop();
    },
  });
  parser.end(html);
  return excluded;
}
export const isRedColor = (argb: string) => red("color:#" + argb.slice(-6));
