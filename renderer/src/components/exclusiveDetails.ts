let installation = 0;

/** Native accordion groups cover dynamic content and portals without unmounting form fields. */
export function installExclusiveDetails(document: Document) {
  const prefix = `workfolio-accordion-${++installation}`;
  const scopes = new WeakMap<Element, string>();
  const managed = new Map<HTMLDetailsElement, { original: string | null; assigned: string }>();
  let sequence = 0;
  const restore = (element: HTMLDetailsElement, previous: { original: string | null; assigned: string }) => {
    if (element.getAttribute("name") !== previous.assigned) return;
    if (previous.original === null) element.removeAttribute("name");
    else element.setAttribute("name", previous.original);
  };
  const sync = () => {
    for (const [element, previous] of managed) if (!element.isConnected) { restore(element, previous); managed.delete(element); }
    for (const element of document.querySelectorAll<HTMLDetailsElement>("details:not([data-accordion-independent])")) {
      // Nested sections share their parent's group; dialogs and retained pages have independent groups.
      const scope = element.parentElement?.closest('details, [role="dialog"], [data-accordion-scope], .persistent-page, .page-body') || document.body;
      let name = scopes.get(scope);
      if (!name) { name = `${prefix}-${++sequence}`; scopes.set(scope, name); }
      const previous = managed.get(element);
      if (!previous) managed.set(element, { original: element.getAttribute("name"), assigned: name });
      else previous.assigned = name;
      if (element.getAttribute("name") !== name) {
        // Joining an existing native group while open otherwise closes the newly mounted item.
        if (element.open) for (const peer of document.querySelectorAll<HTMLDetailsElement>("details[open][name]")) {
          if (peer !== element && peer.getAttribute("name") === name) peer.open = false;
        }
        element.setAttribute("name", name);
      }
    }
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    for (const [element, previous] of managed) restore(element, previous);
    managed.clear();
  };
}
