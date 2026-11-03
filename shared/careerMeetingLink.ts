/** Store provider-independent links; normalize bare hosts only when opening them. */
export function meetingLinkTarget(value: string) {
  let link = value.trim();
  if (/^[\w.-]+\.[a-z]{2,}(?::\d+)?(?:\/|$)/i.test(link)) link = "https://" + link;
  const url = new URL(link);
  if (!["https:", "http:", "zoommtg:", "zoomus:", "msteams:", "ms-teams:", "webex:", "wbx:", "tel:"].includes(url.protocol)) throw new Error("Copy this link into your meeting app to open it.");
  return link;
}
