import { sampleResumeHtml, sampleCoverHtml } from "./sampleTemplates";
export const templatePresets: Record<string, { name: string; css: string }> = {
  original: { name: "Original blue", css: "" },
  slate: {
    name: "Slate",
    css: ".page{border-color:#475569}.top{border-color:#475569}.section-title{color:#475569}.project-name-inline{color:#64748b}",
  },
  emerald: {
    name: "Emerald",
    css: ".page{border-color:#047857}.top{border-color:#047857}.section-title{color:#047857}.project-name-inline{color:#065f46}",
  },
  classic: {
    name: "Classic serif",
    css: "body{font-family:Georgia,serif}.page{border-left:0;padding-left:0}.top{border-top:1px solid #333}.name{font-family:Georgia,serif}.section-title{color:#222;border-bottom:1px solid #ddd}",
  },
  compact: {
    name: "Compact",
    css: "body{font-size:9.5pt;line-height:1.22}.section{margin-top:9px}.job{margin-top:8px}.name{font-size:21pt}li{margin-bottom:3px}",
  },
  minimal: {
    name: "Minimal",
    css: ".page{border:0;padding:0}.top{border-top:0}.section-title{color:#111;border-bottom:1px solid #ddd;padding-bottom:4px}.name{font-size:22pt}.project-name-inline{color:#555}",
  },
};
export function presetHtml(kind: "resume" | "cover", preset: string) {
  const style = templatePresets[preset];
  if (!style) throw new Error("Unknown template style.");
  return (kind === "resume" ? sampleResumeHtml : sampleCoverHtml).replace(
    "</style>",
    style.css + "\n</style>",
  );
}
