import type { CareerApplication, CareerProfile } from "./career";
export function salaryFromDescription(description: string):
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
/** Mirrors the executable branches in the supplied salary script (not its conflicting comments). */
export function bidSalary(p: CareerProfile, a: CareerApplication) {
  const raw = adjustedSalary(p, a),
    min = raw.annualMin,
    max = raw.annualMax,
    mid = (min + max) / 2,
    spread = max - min;
  if (!p.useScriptBidMath) return { min, max, rawMin: min, rawMax: max };
  let low: number, high: number;
  if (spread >= 100000) {
    low = mid + 10000;
    high = mid + 30000;
  } else if (mid >= 200000) {
    low = mid;
    high = mid + p.bidUpperAdd;
  } else if (spread >= 60000) {
    low = max - p.bidWideSubtract;
    high = max + p.bidUpperAdd;
  } else if (spread <= 10000) {
    low = max;
    high = max + p.bidUpperAdd;
  } else {
    low = max - p.bidNormalSubtract;
    high = max + p.bidUpperAdd;
  }
  const floor = (n: number) => Math.floor(n / p.bidRounding) * p.bidRounding;
  let rounded = floor(low);
  if (rounded < floor(min))
    rounded = Math.ceil(low / p.bidRounding) * p.bidRounding;
  return {
    min: Math.max(min, rounded),
    max: Math.max(min, rounded, floor(high)),
    rawMin: min,
    rawMax: max,
  };
}
export function bidSalaryLabel(p: CareerProfile, a: CareerApplication) {
  if (!a.salaryMin) return "";
  const value = bidSalary(p, a),
    k = (n: number) => "$" + Number((n / 1000).toFixed(1)) + "k";
  return (
    (a.salarySource === "Job description"
      ? "JD: "
      : a.salarySource === "Manual"
        ? "Manual: "
        : "Est: ") +
    k(value.min) +
    " - " +
    k(value.max) +
    " (" +
    k(value.rawMin) +
    " - " +
    k(value.rawMax) +
    ")"
  );
}
