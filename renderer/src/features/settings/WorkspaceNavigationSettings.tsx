import { useEffect, useState } from "react";

export type NavigationPage = { id: string; label: string };
export function readNavigationShortcuts(pages: NavigationPage[]): string[] {
  const defaults = pages.slice(0, 9).map(page => page.id);
  try {
    const saved = JSON.parse(localStorage.getItem("workfolio.navigationShortcuts") || "null");
    if (!Array.isArray(saved)) return defaults;
    const used = new Set<string>();
    return defaults.map((_, index) => {
      const value = pages.some(page => page.id === saved[index]) && !used.has(saved[index]) ? saved[index] : "";
      if (value) used.add(value); return value;
    });
  } catch { return defaults; }
}

export function WorkspaceNavigationSettings({ pages, shortcuts, onChange }: {
  pages: NavigationPage[]; shortcuts: string[]; onChange: (values: string[]) => void;
}) {
  const [months, setMonths] = useState("3"), [savedMonths, setSavedMonths] = useState(3);
  const [ready, setReady] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void window.desktop.careerSnapshot(undefined, { includeApplications: false }).then(snapshot => {
      if (live) { const value = snapshot.config.workspace?.archiveMonths ?? 3; setMonths(String(value)); setSavedMonths(value); setReady(true); }
    }).catch(error => { if (live) setError(error.message); });
    return () => { live = false; };
  }, []);
  const valid = Number.isInteger(Number(months)) && Number(months) >= 1 && Number(months) <= 120;
  return <section className="card workspace-navigation-settings">
    <h2>Navigation &amp; Links archive</h2>
    <h3>Sidebar keyboard shortcuts</h3><p>Choose a destination for each Ctrl + number shortcut. Changes are saved automatically.</p>
    <div className="form-grid">{shortcuts.map((value, index) => <label key={index}>Ctrl + {index + 1}<select aria-label={`Ctrl+${index + 1} destination`} value={value} onChange={event => {
      const next = [...shortcuts], other = next.indexOf(event.target.value);
      if (event.target.value && other >= 0 && other !== index) next[other] = next[index];
      next[index] = event.target.value; onChange(next);
    }}><option value="">Unassigned</option>{pages.map(page => <option key={page.id} value={page.id}>{page.label}</option>)}</select></label>)}</div>
    <h3>Links archive period</h3><p>Move jobs older than this many calendar months to Links - old during a full sheet sync. The default is 3 months.</p>
    <div className="archive-period-controls"><label className="archive-period-field">Months to keep in Links<input type="number" aria-label="Links archive months" min="1" max="120" step="1" list="links-archive-periods" disabled={!ready || saving} value={months} onChange={event => setMonths(event.target.value)}/><datalist id="links-archive-periods">{[1, 3, 6, 12, 24].map(value => <option key={value} value={value}/>)}</datalist></label>
      <button disabled={!ready || saving || !valid || Number(months) === savedMonths} onClick={async () => {
        setSaving(true); setError("");
        try { await window.desktop.careerSaveWorkspacePreferences({ archiveMonths: Number(months) }); setSavedMonths(Number(months)); }
        catch (error) { setError((error as Error).message); } finally { setSaving(false); }
      }}>{saving ? "Saving..." : "Save archive period"}</button></div>
    <small>Already archived rows stay in Links - old and remain available to full-data search. Changing this setting does not delete jobs.</small>
    {error && <p role="alert">{error}</p>}
  </section>;
}
