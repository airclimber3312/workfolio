import type { CareerApplication, CareerProfile } from "./career";
export function salaryFromDescription(
  description: string,
):
  | {
      min: number;
      max: number;
      period: "Annual" | "Hourly";
      source: "Job description";
      explanation: string;
    }
  | undefined {
  const pattern =
    /(?:USD\s*|\$)\s*(\d[\d,]*(?:\.\d+)?)\s*([kK]?)\s*(?:-|–|—|to)\s*(?:USD\s*|\$)?\s*(\d[\d,]*(?:\.\d+)?)\s*([kK]?)/g;
  for (const m of description.matchAll(pattern)) {
    const first = Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1),
      last = Number(m[3].replace(/,/g, "")) * (m[4] ? 1000 : 1),
      context = description.slice(
        Math.max(0, m.index! - 90),
        m.index! + m[0].length + 90,
      ),
      hourly = /per\s*hour|\/\s*h(?:ou)?r|hourly|an?\s+hour/i.test(context);
    if (
      first > 0 &&
      last >= first &&
      (hourly ||
        (first >= 20000 &&
          /salary|compensation|base\s*pay|annual|year|USD|\$/i.test(context)))
    )
      return {
        min: first,
        max: last,
        period: hourly ? "Hourly" : "Annual",
        source: "Job description",
        explanation: "Range found in job description: " + m[0],
      };
  }
}
export function adjustedSalary(p: CareerProfile, a: CareerApplication) {
  const factor = 1 + p.salaryAdjustmentPercent / 100,
    period = a.salaryPeriod === "Hourly" ? p.hoursPerYear : 1;
  return {
    annualMin: a.salaryMin * period * factor,
    annualMax: a.salaryMax * period * factor,
    hourlyMin: (a.salaryMin * period * factor) / p.hoursPerYear,
    hourlyMax: (a.salaryMax * period * factor) / p.hoursPerYear,
  };
}
