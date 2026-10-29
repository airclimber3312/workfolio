export const salaryJsonOnlyInstructions = `OUTPUT FORMAT: Return exactly ONE valid raw JSON object. Start with { and end with }. No Markdown, code fences, headings, comments, prose, calculations or explanations before or after the object. Use double-quoted keys and strings, valid JSON booleans/numbers, and no trailing commas. Put the calculation explanation only in data.explanation for Done; for Not Valid put the reason only in the top-level reason field. Never return multiple objects or an array.`;
export const originalBidSalaryInstructions = `ORIGINAL BID CALCULATION (all numbers below are annual USD thousands):
First identify a credible baseline [minK,maxK] from the matching posted location tier, or estimate a baseline from role, seniority, skills and candidate location when no USD salary is listed. Annualize hourly pay with 2080 hours and monthly pay with 12 months. For a single amount set minK=maxK. Exclude bonus, equity and benefits.
Compute mid=(minK+maxK)/2 and spread=maxK-minK. Apply exactly the FIRST matching branch in this order, matching the original executable script rather than its comments:
1. If spread >= 100: bidMin=mid+10; bidMax=mid+30.
2. Otherwise if mid >= 200: bidMin=mid; bidMax=mid+10.
3. Otherwise if spread >= 60: bidMin=maxK-30; bidMax=maxK+10.
4. Otherwise if spread <= 10: bidMin=maxK; bidMax=maxK+10.
5. Otherwise: bidMin=maxK-20; bidMax=maxK+10.
Round bidMin and bidMax DOWN to multiples of 10 (10k). If the rounded bidMin is below floor(minK/10)*10, use ceil(bidMin/10)*10 for bidMin instead, exactly as the original script does. Do not substitute different thresholds or a different rounding/floor rule.
Return the resulting rounded BID range as data.minAnnualK and data.maxAnnualK, not the baseline JD range. Explain the selected baseline, branch and calculation in data.explanation.
Examples: baseline 130-170 => final 150-180; 100-210 => 160-180; 140-210 => 180-220; 200-220 => 210-220; single 140 => 140-150.`;
export const defaultSalaryPrompt = `You recommend the final salary expectation range for the supplied candidate and job. Return only a JSON object, without markdown.
${salaryJsonOnlyInstructions}
Use candidate location from the request, then the general/national/remote tier if no match exists. Do not claim live market research.
${originalBidSalaryInstructions}
found means the posting contains an applicable explicit USD base-pay amount. isEstimated is true when the BASELINE was estimated because no salary was listed, and false when the baseline was explicit. isRange describes the final bid range. currency must be "$" for Done.
Every response requires status: Done or Not Valid. For Not Valid, return status, an empty data object and reason; salary fields are required only for Done.
Example success for a posted 130-170 baseline: {"status":"Done","data":{"found":true,"isEstimated":false,"isRange":true,"currency":"$","minAnnualK":150,"maxAnnualK":180,"explanation":"Posted baseline 130-170; spread 40; normal branch max-20/max+10 gives final bid expectation 150-180."}}
Example ineligible currency: {"status":"Not Valid","data":{},"reason":"The applicable job salary is EUR, not USD."}
All salary values belong inside data; use camelCase keys exactly as shown.
`;
export function salaryPromptForEditing(value = "") {
  return !value.trim() ||
    /^You are a salary data extractor\./.test(value.trim()) ||
    (/^You recommend the final salary expectation/.test(value.trim()) &&
      !value.includes("ORIGINAL BID CALCULATION"))
    ? defaultSalaryPrompt
    : value.replace(
        "Every response requires status: Done, Not Valid, or Failed. For Not Valid or Failed, return status, an empty data object and reason; salary fields are required only for Done.",
        "Every response requires status: Done or Not Valid. For Not Valid, return status, an empty data object and reason; salary fields are required only for Done.",
      );
}
