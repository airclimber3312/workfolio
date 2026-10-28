import type { CareerApplication } from "./career";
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
/** Presentation only: preserve the final AI/manual range without adjusting its values. */
export function salaryRangeLabel(a: CareerApplication) {
  if (!a.salaryMin && !a.salaryMax) return "";
  const currency=a.salaryCurrency||"USD";
  const symbol:Record<string,string>={USD:"$",EUR:"\u20ac",GBP:"\u00a3",JPY:"\u00a5"};
  const prefixCurrency=symbol[currency]||currency+" ";
  const money = (value: number) =>
    value % 1000 === 0 && a.salaryPeriod === "Annual"
      ? prefixCurrency + value / 1000 + "k"
      : prefixCurrency + value.toLocaleString("en-US", { maximumFractionDigits: 20 });
  const prefix =
    a.salarySource === "Job description"
      ? "JD: "
      : a.salarySource === "Manual"
        ? "Manual: "
        : "Est: ";
  return (
    prefix +
    money(a.salaryMin) +
    " - " +
    money(a.salaryMax) +
    (a.salaryPeriod === "Hourly" ? " / hour" : "")
  );
}

/** Decimal unit conversion avoids introducing binary multiplication artifacts. */
export function annualThousandsToDollars(value: unknown) {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))(?:e([+-]?\d+))?$/i.exec(
    String(value).trim(),
  );
  return match ? Number(match[1] + "e" + (Number(match[2] || 0) + 3)) : NaN;
}
