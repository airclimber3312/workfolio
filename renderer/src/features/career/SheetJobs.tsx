import {useDebouncedValue} from '../../hooks/useDebouncedValue';
import { SearchInput } from "../../components/SearchInput";
import {GeneratedDocumentDialog} from "./GeneratedDocumentsView";
import {AtsAssessmentDialog} from "./AtsAssessmentDialog";
import { CallDialog } from "./CallDialogs";
import { type CareerCall } from "../../../../shared/careerCalls";
import { CallCalendar } from "./CallCalendar";
import { profileReadOnly } from "../../../../shared/careerReadiness";
import { matchesSearch } from "../../../../shared/search";
import { WorkflowActivity } from "./WorkflowActivity";
import { ProfileLinkFilter } from "./ProfileLinkFilter";
import { useJobPreferences } from "./useJobPreferences";
import { workflowMissing, type CareerReadiness } from "../../../../shared/careerReadiness";
import { useJobRules } from "./useJobRules";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDownAZ, ArrowUpZA, RefreshCw, X } from "lucide-react";
import { CareerChoiceSelect } from "./CareerChoiceSelect";
import {
  applyStatuses,
  type AtsAssessment,
  type GeneratedDocumentSummary,
  type CareerApplication,
  type CareerJobScope,
  type CareerRuleJob,
  type CareerFormattingUpdate,
  type CareerBatchTask,
  type CareerProfile,
} from "../../../../shared/career";
import { isHttpsJobLink } from "../../../../shared/careerRules";
import { displayDate, profileToday } from "../../../../shared/careerWorkbook";
import { salaryRangeLabel } from "../../../../shared/careerSalary";
import { generationSteps, generationStepLabels, generationStepStatus, type GenerationStep } from "../../../../shared/careerGeneration";
import { importResultMessage } from "../../../../shared/careerImport";
import type { Perform } from "./SheetSetup";
const JOBS_PER_PAGE = 20;
const dismissedWorkflowWarningsKey = "workfolio.dismissedWorkflowWarnings";
const generationStatusLines = ["tailor", "salary"] as const;
const hasGenerationIssue = (job: CareerApplication, tasks: ReadonlyMap<string, CareerBatchTask>) =>
  generationSteps.some(step => {
    const status = generationStepStatus(job, step, tasks.get(job.id + ":" + step));
    return status === "Failed" || status === "Missing";
  });
export function SheetJobs({
  profiles,
  visible: workspaceVisible = true,
  onJobScope,
  otherDateJobs,
  applications,
  tasks,
  busy: externalBusy,
  perform,
  refresh,
  onFormatting,
  batchMode = true,
  selectedDate,
  onDateChange,
  batchAutoWorkflowAfterCopy = false,
  syncOnDateChange = true,
  readiness,
  protectDuringGeneration = false,
  generationProtectionByProfile,
}: {
  protectDuringGeneration?: boolean;
  generationProtectionByProfile?: Record<string, boolean>;
  visible?: boolean;
  profiles: CareerProfile[];
  onJobScope: (scope: CareerJobScope, read?: boolean) => Promise<void>;
  otherDateJobs?: CareerRuleJob[];
  applications: CareerApplication[];
  tasks: CareerBatchTask[];
  busy: boolean;
  perform: Perform;
  refresh: (includeJobs?: boolean) => Promise<void>;
  onFormatting?: (updates: CareerFormattingUpdate[]) => void;
  batchMode?: boolean;
  selectedDate?: string;
  onDateChange?: (date: string) => void;
  batchAutoWorkflowAfterCopy?: boolean;
  syncOnDateChange?: boolean;
  readiness?: Record<string, CareerReadiness>;
}) {
  const [dismissedWorkflowWarnings, setDismissedWorkflowWarnings] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(dismissedWorkflowWarningsKey) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter(id => typeof id === "string") : []);
    } catch {
      return new Set();
    }
  });
  const dismissWorkflowWarning = (taskId: string) => {
    const next = new Set(dismissedWorkflowWarnings).add(taskId);
    setDismissedWorkflowWarnings(next);
    try {
      localStorage.setItem(dismissedWorkflowWarningsKey, JSON.stringify([...next]));
    } catch { /* Keep the warning dismissed in this view if storage is unavailable. */ }
  };
  const [jobCalls, setJobCalls] = useState<CareerCall[]>([]);
  useEffect(() => { void window.desktop.careerCallCalendar().then(data => setJobCalls(data.calls)).catch(() => {}); }, []);
  const closeCallHistory = async () => {
    setCallJob(undefined);
    try { setJobCalls((await window.desktop.careerCallCalendar()).calls); } catch { /* The history dialog reports load errors. */ }
  };
  const readOnly = profiles.some(profileReadOnly);
  const jobOptions = useJobPreferences(batchMode ? undefined : profiles[0]?.id);
  const {
    aggressive,
    removeNotValid,
    onlyMissingOrFailed,
    fillDocumentContents,
    evaluateAts,
    onlyFailed,
    searchAcrossDates,
  } = jobOptions.preferences;
  const [autoSync, setAutoSync] = useState(syncOnDateChange);
  useEffect(() => setAutoSync(syncOnDateChange), [syncOnDateChange]);
  const [localDate, setLocalDate] = useState(() =>
      profileToday(
        profiles[0] || {
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      ),
    ),
    [query, setQuery] = useState(""),
    [searchBusy, setSearchBusy] = useState(false),
    [searchError, setSearchError] = useState(""),
    [formattingPending, setFormattingPending] = useState(false),
    [formattingError, setFormattingError] = useState(""),
    [searchResult, setSearchResult] = useState<{
      key: string;
      query: string;
      applications: CareerApplication[];
      next: Record<string, number | null>;
    }>(),
    [selected, setSelected] = useState<string[]>([]),
    [callJob, setCallJob] = useState<CareerApplication>(),
    [editing, setEditing] = useState<CareerApplication>(),
    [editingOriginal, setEditingOriginal] = useState<CareerApplication>(),
    [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc"),
    [page, setPage] = useState(0),
    [importErrors, setImportErrors] = useState<string[]>([]),
    [runAfterCopy, setRunAfterCopy] = useState(
      batchMode
        ? batchAutoWorkflowAfterCopy
        : !!profiles[0]?.autoWorkflowAfterCopy,
    );
  const [linkProfileIds, setLinkProfileIds] = useState<string[] | null>(null);
  const dateControlId = useId();
  const [generatedDocuments,setGeneratedDocuments]=useState<Record<string,GeneratedDocumentSummary>>({});
  const [documentDialog,setDocumentDialog]=useState<{job:CareerApplication;documentId:string;kind:"resume"|"cover"}>();
  const [atsDialog,setAtsDialog]=useState<{job:CareerApplication;documentId:string;request:Promise<{assessment?:AtsAssessment|null;error?:string}>}>();
  const [atsPending,setAtsPending]=useState<"read"|"evaluate">();
  const openAts=(job:CareerApplication,documentId:string,evaluate:boolean)=>{
    setAtsPending(evaluate?"evaluate":"read");
    const request=window.desktop.careerAtsAssessment(job.profileId,documentId,evaluate).then(assessment=>{
      if(assessment)setGeneratedDocuments(previous=>{
        const saved=previous[job.id];
        return saved?.id===documentId?{...previous,[job.id]:{...saved,atsScore:assessment.score}}:previous;
      });
      return {assessment};
    },(error:Error)=>({error:error.message.replace(/^Error invoking remote method '[^']+': Error: /,"")})).finally(()=>setAtsPending(undefined));
    setAtsDialog({job,documentId,request});
  };
  const savedCopyPreference = batchMode
    ? batchAutoWorkflowAfterCopy
    : !!profiles[0]?.autoWorkflowAfterCopy;
  const busy = externalBusy || searchBusy || !jobOptions.ready;
  const searchSequence = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      searchSequence.current++;
    };
  }, []);
  useEffect(() => {
    setRunAfterCopy(savedCopyPreference);
  }, [savedCopyPreference, batchMode, profiles[0]?.id]);
  const date = selectedDate ?? localDate;
  const setDate = (value: string) => {
    setLocalDate(value);
    onDateChange?.(value);
  };
  const allIds = profiles.map((p) => p.id);
  const visibleProfiles = batchMode && linkProfileIds !== null ? profiles.filter((p) => linkProfileIds.includes(p.id)) : profiles;
  const visibleIds = visibleProfiles.map((p) => p.id);
  const ids = allIds;
  const protectedProfileCount = ids.filter(id => generationProtectionByProfile?.[id] ?? protectDuringGeneration).length;
  const allProfilesProtected = ids.length > 0 && protectedProfileCount === ids.length;
  const profileKey = allIds.join("|");
  const queryDate = searchAcrossDates ? undefined : date;
  const syncingScope = useRef("");
  useEffect(() => {
    if (!workspaceVisible || !jobOptions.ready) return;
    const profileIds = profileKey && queryDate !== "" ? profileKey.split("|") : [];
    if (syncingScope.current === JSON.stringify([profileKey, queryDate])) return;
    void onJobScope({profileIds, date: queryDate || undefined}).catch(error => setSearchError(error.message));
  }, [profileKey, queryDate, onJobScope, workspaceVisible, jobOptions.ready]);
  const ruleJobs = useMemo(() => [...applications, ...(otherDateJobs || [])], [applications, otherDateJobs]);
  const rules = useJobRules(profiles, ruleJobs);
  const searchScope = [...visibleIds].sort().join("|") + "\n";
  const currentSearch =
    searchResult?.key.startsWith(searchScope) ? searchResult : undefined;
  const activeSearch = searchAcrossDates ? currentSearch : undefined;
  const liveJobs=useMemo(()=>new Map(applications.map(job=>[job.id,job])),[applications]);
  const generationTasks = useMemo(() => {
    const latest = new Map<string, CareerBatchTask>();
    for (const task of tasks) {
      if (task.action === "salary" || task.action === "tailor")
        latest.set(task.applicationId + ":" + task.action, task);
    }
    return latest;
  }, [tasks]);
  const statusFor = (job: CareerApplication, step: GenerationStep) =>
    generationStepStatus(job, step, generationTasks.get(job.id + ":" + step));
  const search=useDebouncedValue(query);
  const rows=useMemo(()=>{
    const scope=new Set(searchScope.trim().split("|"));
    const failed=new Set(tasks.filter(task=>task.state==="Error").map(task=>task.applicationId));
    const searched=activeSearch?activeSearch.applications.map(job=>{
      const live=liveJobs.get(job.id);
      return live&&live.updatedAt>=job.updatedAt?live:job;
    }):applications;
    return searched.filter(job=>scope.has(job.profileId)&&
      (activeSearch||job.date===date)&&
      (!onlyFailed || failed.has(job.id) || hasGenerationIssue(job, generationTasks)) &&
      (searchAcrossDates||matchesSearch(search,[job.title,job.company,job.stack,job.url])));
  },[applications,activeSearch,date,generationTasks,liveJobs,onlyFailed,search,searchAcrossDates,searchScope,tasks]);
  useEffect(()=>{
    if(!searchAcrossDates){setPage(0);setSelected(previous=>previous.length?[]:previous);}
  },[search,searchAcrossDates]);
  // Display/search filters never narrow batch action targets. Only the batch
  // profile selection, action date and explicitly checked jobs determine them.
  const actionSource = searchAcrossDates
    ? [...liveJobs.values(), ...(searchResult?.applications || []).filter(a => !liveJobs.has(a.id))]
    : applications;
  const actionRows = batchMode
    ? actionSource.filter(a => allIds.includes(a.profileId) && (searchAcrossDates || a.date === date))
    : rows;
  const visible = rows.slice(page * JOBS_PER_PAGE, (page + 1) * JOBS_PER_PAGE),
    days = [...new Set(visible.map((a) => a.date))].sort().reverse(),
    selectedRows = actionRows.filter((a) => selected.includes(a.id)),
    selection = selected.length
      ? selectedRows.map((a) => a.id)
      : !searchAcrossDates && date
        ? actionRows.map((a) => a.id)
        : [];
  const visibleDocuments=JSON.stringify(visible.map(job=>[job.profileId,job.id,job.updatedAt]));
  const completedDocumentTasks=tasks.filter(task=>["tailor","ats"].includes(task.action)&&task.state!=="Running"&&task.state!=="Queued").map(task=>task.id+":"+task.state).join(",");
  useEffect(()=>{
    let active=true;
    const groups=new Map<string,string[]>();
    for(const [profile,id] of JSON.parse(visibleDocuments) as [string,string,number][]){
      const ids=groups.get(profile)??[];
      ids.push(id);
      groups.set(profile,ids);
    }
    void Promise.all([...groups].map(([profile,ids])=>
      window.desktop.careerGeneratedDocuments(profile,ids).catch(()=>[])
    )).then(results=>{
      if(!active)return;
      const latest:Record<string,GeneratedDocumentSummary>={};
      for(const item of results.flat())latest[item.applicationId]??=item;
      setGeneratedDocuments(latest);
    });
    return ()=>{active=false;};
  },[visibleDocuments,completedDocumentTasks]);
  const documentButton=(job:CareerApplication,kind:"resume"|"cover")=>{
    const documentId=generatedDocuments[job.id]?.id;
    const label=kind==="resume"?"Resume":"Cover letter",url=kind==="resume"?job.resumeUrl:job.coverUrl;
    if(documentId)return <button className="job-document-button" onClick={()=>setDocumentDialog({job,documentId,kind})}>View {label.toLowerCase()}</button>;
    if(/^(https:|file:)/.test(url))return <button className="job-document-button" onClick={()=>void perform("",()=>window.desktop.careerOpenUrl(url))}>Open {label.toLowerCase()} link</button>;
    return null;
  };
  const atsCell=(job:CareerApplication)=>{
    const document=generatedDocuments[job.id];
    if(!document)return null;
    if(document.atsScore!=null)return <button className="job-document-button ats-score-button" title="View AI ATS assessment" onClick={()=>openAts(job,document.id,false)}>{document.atsScore}/100</button>;
    if(tasks.some(task=>task.applicationId===job.id&&task.action==="ats"&&["Queued","Running"].includes(task.state)))return <small role="status">Evaluating...</small>;
    return readOnly?null:<button className="job-document-button" onClick={()=>openAts(job,document.id,true)}>Evaluate ATS</button>;
  };
  useEffect(() => {
    const ids = new Set(applications.map((app) => app.id));
    setSearchResult((previous) =>
      previous && previous.applications.some((app) => !ids.has(app.id))
        ? {
            ...previous,
            applications: previous.applications.filter((app) =>
              ids.has(app.id),
            ),
          }
        : previous,
    );
  }, [applications]);
  useEffect(() => {
    setPage((previous) =>
      Math.min(
        previous,
        Math.max(0, Math.ceil(rows.length / JOBS_PER_PAGE) - 1),
      ),
    );
  }, [rows.length]);
  const activeTasks = tasks.filter(
    (t) => ids.includes(t.profileId) && ["Running", "Queued"].includes(t.state),
  );
  const hasActive = activeTasks.length > 0;
  const hasMoreSearch =
    !!currentSearch &&
    Object.values(currentSearch.next).some((value) => value !== null);
  const searchJobs = async (more = false) => {
    const submittedQuery = more ? currentSearch?.query || "" : query.trim();
    if (busy || submittedQuery.length < 2 || !visibleIds.length) return;
    const sequence = ++searchSequence.current;
    const previous = more ? currentSearch : undefined;
    setSearchBusy(true);
    setSearchError("");
    try {
      const results = await Promise.all(
        visibleProfiles.map(async (profile) => {
          if (previous?.next[profile.id] === null)
            return { id: profile.id, result: null };
          return {
            id: profile.id,
            result: await window.desktop.careerSearchJobs(
              profile.id,
              submittedQuery,
              previous?.next[profile.id] || 0,
            ),
          };
        }),
      );
      if (sequence !== searchSequence.current) return;
      const jobs = new Map(
        (previous?.applications || []).map((a) => [a.id, a]),
      );
      const next = { ...previous?.next };
      for (const { id, result } of results) {
        if (!result) continue;
        for (const app of result.applications) jobs.set(app.id, app);
        next[id] = result.hasMore ? result.nextOffset : null;
      }
      setSearchResult({
        key: searchScope + submittedQuery.toLowerCase(),
        query: submittedQuery,
        applications: [...jobs.values()],
        next,
      });
      if (!more) {
        setPage(0);
        setSelected([]);
      } else
        setPage(
          Math.floor((previous?.applications.length || 0) / JOBS_PER_PAGE),
        );
      await refresh();
    } catch (error) {
      if (sequence === searchSequence.current)
        setSearchError(
          (error as Error).message.replace(
            /^Error invoking remote method '[^']+': Error: /,
            "",
          ),
        );
    } finally {
      if (sequence === searchSequence.current) setSearchBusy(false);
    }
  };
  const missingTemplates = profiles.some(
    (p) => !p.defaultResumeTemplate || !p.defaultCoverTemplate || !!readiness?.[p.id]?.documents.length,
  );
  const missingSalarySetup = profiles.some(p => !!readiness?.[p.id]?.salary.length);
  const missingWorkflowSetup = profiles.some(p => !!workflowMissing(readiness?.[p.id]).length);
  const alreadyRunning = (action: "salary" | "tailor") =>
    activeTasks.some((t) => t.action === action || t.action === "workflow");
  const clearGenerated = (kind: "salary" | "documents" | "all") => {
    if (
      !window.confirm(
        kind === "salary" ? "Clear salary results for these jobs from the app and Google Sheets?" :
          "Clear results for these jobs from the app and Google Sheets? Workfolio also deletes their generated resume and cover letter files unless another job uses them.",
      )
    )
      return;
    void perform("Generation results cleared.", async () => {
      await window.desktop.careerClearGenerated(ids, selection, kind);
      await refresh();
    });
  };
  const start = (
    action: "prepare" | "salary" | "tailor" | "contents" | "workflow",
    failed = false,
  ) =>
    void perform("Google Sheets batch queued.", async () => {
      const targets = failed
        ? selection.filter(
            (id) =>
              tasks.some(
                (t) => t.state === "Error" && t.applicationId === id,
              ) ||
              applications.some(
                (a) => a.id === id && hasGenerationIssue(a, generationTasks),
              ),
          )
        : selection;
      if (
        !targets.length &&
        !(
          action === "workflow" &&
          !searchAcrossDates &&
          date &&
          !selected.length
        )
      )
        throw new Error("No matching job rows.");
      await window.desktop.careerBatchStart(
        failed ? "retry" : action,
        ids,
        action === "workflow" && !failed && !searchAcrossDates && date && !selected.length ? undefined : [...new Set(targets)],
        {
          aggressive,
          removeNotValid,
          onlyMissingOrFailed: failed ? false : onlyMissingOrFailed,
          ...(action === "workflow" && !failed
            ? {
                date: searchAcrossDates ? undefined : date || undefined,
                allForDate: !searchAcrossDates && !selected.length && !!date,
                fillDocumentContents,
                evaluateAts,
              }
            : {}),
        },
      );
      await refresh(false);
    }, undefined, action === "workflow" ? "Queuing workflow for the selected profiles..." : "Queuing jobs...");
  const importRows = async (value: string, html = "") => {
    const result = await window.desktop.careerBatchImport(
      allIds,
      value,
      html,
      date || undefined,
    );
    setImportErrors(
      (result.errors || []).map(
        (error) =>
          (profiles.find((p) => p.id === error.profileId)?.label ||
            profiles.find((p) => p.id === error.profileId)?.preferredName ||
            profiles.find((p) => p.id === error.profileId)?.name) +
          ": " +
          error.message,
      ),
    );
    const scheduleFormatting = () => {
      if (!result.applications.length) return;
      setFormattingPending(true);
      setFormattingError("");
      window.setTimeout(() => {
        void Promise.allSettled(
          profiles.map((profile) =>
            window.desktop.careerRefreshFormatting(
              profile.id,
              result.applications,
            ),
          ),
        )
          .then(async (results) => {
            const updates = results.flatMap((result) =>
              result.status === "fulfilled" ? result.value : [],
            );
            if (onFormatting) onFormatting(updates);
            else await refresh();
            const errors = results.flatMap((result, index) =>
              result.status === "rejected"
                ? [
                    (profiles[index].label || profiles[index].name) +
                      ": " +
                      (result.reason as Error).message,
                  ]
                : [],
            );
            if (mounted.current) setFormattingError(errors.join("\n"));
          })
          .catch((error) => {
            if (mounted.current) setFormattingError(error.message);
          })
          .finally(() => {
            if (mounted.current) setFormattingPending(false);
          });
      }, 5000);
    };
    if (runAfterCopy && !missingTemplates && !missingWorkflowSetup && result.applications.length) {
      const failedProfiles = new Set(
        (result.errors || []).map((e) => e.profileId),
      );
      const targets = allIds.filter((id) => !failedProfiles.has(id));
      try {
        if (targets.length) await window.desktop.careerBatchStart(
          "workflow",
          targets,
          undefined,
          {
            date: date || undefined,
            allForDate: true,
            aggressive,
            onlyMissingOrFailed: true,
            removeNotValid,
            fillDocumentContents,
            evaluateAts,
          },
        );
      } catch (error) {
        scheduleFormatting();
        throw error;
      }
      if (result.errors?.length) scheduleFormatting();
    } else scheduleFormatting();
    await refresh();
    return result.errors?.length
      ? "Some Google Sheets could not receive the copied links. See the per-profile errors."
      : importResultMessage(result, profiles) +
          (runAfterCopy && !missingTemplates && !missingWorkflowSetup && result.applications.length
            ? " Complete workflow queued for all unfinished jobs on this date."
            : "");
  };
  const copyClipboard = () =>
    void perform("", async () => {
      const clipboard = await window.desktop.careerReadClipboard();
      if (!clipboard.text.trim())
        throw new Error(
          "Copy job links or sheet rows to your clipboard first.",
        );
      return importRows(clipboard.text, clipboard.html);
    });
  return (
    <>
      {tasks.filter(task => task.action === "workflow" && task.state === "Error" &&
        !dismissedWorkflowWarnings.has(task.id) &&
        allIds.includes(task.profileId) && (!task.workflowScope?.date || task.workflowScope.date === date)).map(task => (
        <div key={task.id} className="alert warning-text career-workflow-warning">
          <span role="alert">
            {profiles.find(profile => profile.id === task.profileId)?.label} · Last complete workflow · {task.error}
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label="Dismiss workflow warning"
            title="Dismiss workflow warning"
            onClick={() => dismissWorkflowWarning(task.id)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      ))}
      {!!importErrors.length && (
        <section className="card" role="alert">
          <h3>Some profile sheets could not receive links</h3>
          {importErrors.map((error) => (
            <p key={error}>{error}</p>
          ))}
          <p>Retry copying after resolving access.</p>
        </section>
      )}
      {
        <fieldset className="card native-jobs-actions" disabled={readOnly}>
          <div className="native-section-heading">
            <div>
              <h2>
                {batchMode ? "Jobs across selected profiles" : "Job actions"}
              </h2>
              <p>
                {batchMode
                  ? "Actions use checked jobs, or all jobs on this date across the profiles included above. Links filters affect searching and display only."
                  : "Run actions on checked jobs, or all jobs on the selected date. Flagged jobs are included."}
              </p>
            </div>
            {batchMode && (
              <button
                className="primary"
                disabled={
                  busy || tasks.some(t => allIds.includes(t.profileId) && ["Queued", "Running"].includes(t.state)) || !allIds.length || !date || searchAcrossDates
                }
                onClick={copyClipboard}
              >
                Copy clipboard to selected profiles
              </button>
            )}
          </div>
          <label className="native-check">
            <input
              type="checkbox"
              checked={runAfterCopy}
              disabled={busy || hasActive}
              onChange={(e) => {
                const enabled = e.target.checked;
                setRunAfterCopy(enabled);
                void perform(
                  "Clipboard workflow preference saved.",
                  async () => {
                    try {
                      await window.desktop.careerSaveCopyWorkflowPreference(
                        batchMode ? undefined : profiles[0]?.id,
                        enabled,
                      );
                      await refresh();
                    } catch (error) {
                      setRunAfterCopy(savedCopyPreference);
                      throw error;
                    }
                  },
                );
              }}
            />
            Run complete workflow for this date after clipboard copying
          </label>
          <small>Includes earlier unfinished batches for the same date and keeps completed generation results.</small>
          {missingTemplates && (
            <p role="status">
              Complete the missing document-generation settings listed on the profile to enable resumes, cover letters and the complete workflow.
            </p>
          )}
          {!!activeTasks.length && (
            <WorkflowActivity tasks={activeTasks} busy={busy} onCancel={() =>
              void perform("Cancellation requested. Completed results are kept.", () => window.desktop.careerBatchCancel())
            } />
          )}
          <label className="native-check">
            <input type="checkbox" checked={allProfilesProtected} disabled={busy || !ids.length}
              ref={node => { if (node) node.indeterminate = protectedProfileCount > 0 && !allProfilesProtected; }}
              onChange={e => { const enabled = e.target.checked; void perform("Google Sheet protection preference saved.", async () => {
                await window.desktop.careerSaveGenerationLock(enabled, ids);
                await refresh();
              }); }} />
            Protect Google Sheets during generation
          </label>
          <small>{batchMode ? "Applies to the selected profiles. " : "Applies to this profile. "}Temporarily protects Links during generation and document text syncing. Turn it off to release the Workfolio lock. The sheet owner and service account can still edit.</small>
          <div className="button-row">
            <label className="native-check">
              <input
                type="checkbox"
                disabled={!jobOptions.ready}
                checked={aggressive}
                onChange={(e) =>
                  jobOptions.update("aggressive", e.target.checked)
                }
              />
              Aggressive mode
            </label>
            <label className="native-check">
              <input
                type="checkbox"
                disabled={!jobOptions.ready}
                checked={removeNotValid}
                onChange={(e) =>
                  jobOptions.update("removeNotValid", e.target.checked)
                }
              />
              Remove Not Valid jobs
            </label>
            <label className="native-check">
              <input
                type="checkbox"
                disabled={!jobOptions.ready}
                checked={onlyMissingOrFailed}
                onChange={(e) =>
                  jobOptions.update("onlyMissingOrFailed", e.target.checked)
                }
              />
              Generate only empty / failed results
            </label>
            <label className="native-check">
              <input type="checkbox" disabled={!jobOptions.ready} checked={fillDocumentContents}
                onChange={e => jobOptions.update("fillDocumentContents", e.target.checked)} />
              Copy newly generated document text to Sheets
            </label>
            <label className="native-check">
              <input type="checkbox" disabled={!jobOptions.ready} checked={evaluateAts}
                onChange={e=>jobOptions.update("evaluateAts",e.target.checked)}/>
              Evaluate ATS with AI during workflow
            </label>
          </div>
          {formattingPending && (
            <p className="muted" role="status">
              Updating red-row markers from Google Sheets...
            </p>
          )}
          {formattingError && <p role="alert">{formattingError}</p>}
          {jobOptions.error && <p role="alert">{jobOptions.error}</p>}
          {aggressive && (
            <p className="muted">
              Profiles run in parallel up to your Settings limit. When protection
              is enabled, each profile?s Links sheet stays locked
              through retries, syncing and verification. Not Valid and permanent
              errors are excluded from retries.
            </p>
          )}
          <div className="button-row">
            <button
              disabled={busy || !selection.length || alreadyRunning("salary") || missingSalarySetup}
              onClick={() => start("salary")}
            >
              Generate salaries
            </button>
            <button
              disabled={
                busy ||
                !selection.length ||
                alreadyRunning("tailor") ||
                missingTemplates
              }
              onClick={() => start("tailor")}
            >
              Generate resumes & covers
            </button>
            <button disabled={busy || hasActive || !selection.length} onClick={() => start("contents")}
              title="Copy saved resume and cover letter text into the Resume Content and CoverLetter Content columns in Google Sheets.">
              Copy document text to Sheets
            </button>
            <button
              className="primary career-workflow-primary"
              disabled={
                busy ||
                !selection.length ||
                !ids.length ||
                hasActive ||
                missingTemplates || missingWorkflowSetup
              }
              onClick={() => start("workflow")}
            >
              Run complete workflow
            </button>
            <button
              disabled={
                busy ||
                hasActive ||
                missingWorkflowSetup || missingTemplates ||
                !selection.some(
                  (id) =>
                    tasks.some(
                      (t) => t.state === "Error" && t.applicationId === id,
                    ) ||
                    applications.some(
                      (a) => a.id === id && hasGenerationIssue(a, generationTasks),
                    ),
                )
              }
              onClick={() => start("workflow", true)}
            >
              Retry failed jobs
            </button>
            <button
              disabled={busy || hasActive || !date || !ids.length}
              onClick={() => void perform("", async () => {
                const results = await window.desktop.careerSyncGenerationStatus(ids, date);
                await refresh();
                const errors = results.filter(result => result.error).map(result =>
                  (profiles.find(profile => profile.id === result.profileId)?.label || "Google Sheet") + " · " + result.error);
                if (errors.length) throw new Error(errors.join("\n"));
                return results.map(result => result.message).join(" ");
              })}
            >
              Update Sheet statuses for this date
            </button>
            <button
              disabled={busy || hasActive || !selection.length}
              onClick={() => clearGenerated("salary")}
            >
              Clear salaries
            </button>
            <button
              disabled={busy || hasActive || !selection.length}
              onClick={() => clearGenerated("documents")}
            >
              Clear resumes & covers
            </button>
            <button
              disabled={busy || hasActive || !selection.length}
              onClick={() => clearGenerated("all")}
            >
              Clear all generation results
            </button>
          </div>
        </fieldset>
      }
      <section className="card">
        {!batchMode && (
          <div className="native-section-heading">
            <h3>Links</h3>
            <button
              className="primary"
              disabled={readOnly || busy || hasActive || !date || searchAcrossDates}
              onClick={copyClipboard}
            >
              Copy clipboard for selected date
            </button>
          </div>
        )}
        {batchMode && <div className="native-section-heading">
          <h3>Links</h3>
          <ProfileLinkFilter profiles={profiles} value={linkProfileIds} onChange={(value) => {
            searchSequence.current++;
            setSearchBusy(false);
            setSearchError("");
            setLinkProfileIds(value);
            setPage(0);
          }} />
        </div>}
        <div className="native-job-filters">
          <div className="career-date-filter">
            <label htmlFor={dateControlId}>Date</label>
            <div className="career-date-control">
              <input
                id={dateControlId}
                type="date"
                aria-label={batchMode ? "Batch date" : "Job date"}
                value={date}
                disabled={searchAcrossDates || busy}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setDate(nextDate);
                  setPage(0);
                  setSelected([]);
                  if (autoSync && /^\d{4}-\d{2}-\d{2}$/.test(nextDate))
                    void perform("", async () => {
                      const key = JSON.stringify([profileKey, nextDate]);
                      syncingScope.current = key;
                      await onJobScope({profileIds: allIds, date: nextDate}, false);
                      try {
                        await Promise.all(
                          visibleProfiles
                            .filter((profile) => profile.sheetId)
                            .map((profile) =>
                              window.desktop.careerSyncDate(
                                profile.id,
                                nextDate,
                                {
                                  ifChanged: true,
                                },
                              ),
                            ),
                        );
                        await refresh();
                      } finally {
                        if (syncingScope.current === key) syncingScope.current = "";
                      }
                    });
                }}
              />
              {batchMode && (
                <button
                  type="button"
                  aria-label="Refresh selected date"
                  title="Show and refresh Links for the visible profiles and date"
                  disabled={busy || hasActive || !date || !visibleIds.length}
                  onClick={() => {
                    if (searchAcrossDates)
                      jobOptions.update("searchAcrossDates", false);
                    setPage(0);
                    setSelected([]);
                    void perform(
                      "Selected profiles' date links refreshed.",
                      async () => {
                        await Promise.all(
                          visibleProfiles.map((profile) =>
                            window.desktop.careerSyncDate(profile.id, date),
                          ),
                        );
                        await refresh();
                      },
                    );
                  }}
                >
                  <RefreshCw size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
          <div className="career-search-field">
            <label className="career-search-filter">
              Search jobs
              <SearchInput
                aria-label="Search Google Sheet jobs"
                value={query}
                disabled={busy}
                maxLength={200}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && searchAcrossDates) {
                    e.preventDefault();
                    void searchJobs();
                  }
                }}
                onChange={(e) => {
                  setQuery(e.target.value);
                }}
                placeholder="All words, any order: senior full stack"
              />
            </label>
            {searchAcrossDates && (
              <button
                className="career-search-submit"
                disabled={busy || query.trim().length < 2 || !visibleIds.length}
                onClick={() => void searchJobs()}
              >
                {searchBusy ? "Searching Sheets..." : "Search Sheets"}
              </button>
            )}
          </div>
          <div
            className="career-job-filter-options"
            role="group"
            aria-label="Job search filters"
          >
            <label
              className="native-check career-filter-toggle"
              title="When off, date changes show cached jobs only. Use Refresh to fetch from Google Sheets."
            >
              <input
                type="checkbox"
                checked={autoSync}
                disabled={busy}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setAutoSync(enabled);
                  void perform("Date sync preference saved.", async () => {
                    try {
                      await window.desktop.careerSaveDateSyncPreference(
                        enabled,
                      );
                      await refresh();
                    } catch (error) {
                      setAutoSync(syncOnDateChange);
                      throw error;
                    }
                  });
                }}
              />
              <span>Sync when changing date</span>
            </label>
            <label className="native-check career-filter-toggle">
              <input
                type="checkbox"
                checked={searchAcrossDates}
                disabled={busy}
                onChange={(e) => {
                  jobOptions.update("searchAcrossDates", e.target.checked);
                  setPage(0);
                  setSelected([]);
                  setSearchError("");
                }}
              />
              <span>Search across all dates</span>
            </label>
            <label className="native-check career-filter-toggle">
              <input
                type="checkbox"
                checked={onlyFailed}
                disabled={busy}
                onChange={(e) => {
                  jobOptions.update("onlyFailed", e.target.checked);
                  setPage(0);
                }}
              />
              <span>Failed or missing results only</span>
            </label>
          </div>
        </div>
        {searchAcrossDates && (
          <p className="muted" role="status" aria-live="polite">
            {searchBusy
              ? "Searching Links and Links - old in Google Sheets; loading matching jobs only..."
              : currentSearch
                ? `${rows.length} matching jobs loaded${hasMoreSearch ? "; more matches available" : ""}. Check jobs to run actions across dates.`
                : "Showing cached jobs for the selected date. Enter at least two characters and press Search Sheets to search across dates."}
          </p>
        )}
        {!!searchError && <p role="alert">{searchError}</p>}
        <p className="muted">
          {selected.length
            ? `${selection.length} selected jobs`
            : !searchAcrossDates && date
              ? `${selection.length} jobs on the selected date`
              : "Select jobs or choose a date to run an action."}
        </p>
        <div className="native-section-heading career-jobs-toolbar">
          <span>
            {rows.length} jobs / {visibleProfiles.length} {batchMode ? "visible" : "selected"} profiles
          </span>
          <fieldset className="button-row career-job-actions career-readonly-controls" disabled={readOnly}>
            <button onClick={() => setSelected(rows.map((a) => a.id))}>
              Select all filtered jobs
            </button>
            <button onClick={() => setSelected([])}>Clear selection</button>
            <button
              className="career-stack-sort-button"
              aria-label="Sort by tech stack"
              title={
                searchAcrossDates
                  ? "Switch to the date view to sort jobs"
                  : `Sort this date by tech stack: ${sortDirection === "asc" ? "A to Z" : "Z to A"}`
              }
              disabled={
                busy || hasActive || !date || !ids.length || searchAcrossDates
              }
              onClick={() =>
                void perform(
                  "Selected date sorted by tech stack.",
                  async () => {
                    await window.desktop.careerSortByStack(
                      ids,
                      date,
                      sortDirection,
                    );
                    setSortDirection(sortDirection === "asc" ? "desc" : "asc");
                    await refresh();
                  },
                )
              }
            >
              {sortDirection === "asc" ? (
                <ArrowDownAZ size={16} aria-hidden="true" />
              ) : (
                <ArrowUpZA size={16} aria-hidden="true" />
              )}
              Sort by tech stack
            </button>
            <button
              disabled={busy || hasActive || !selection.length}
              title="Use the saved rules in Shared lists / URL cleaning rules"
              onClick={() =>
                void perform("", async () => {
                  const results = await window.desktop.careerCleanUrls(
                    ids,
                    selection,
                  );
                  await refresh();
                  const message = results
                    .map(
                      (result) =>
                        (profiles.find(
                          (profile) => profile.id === result.profileId,
                        )?.label ||
                          profiles.find(
                            (profile) => profile.id === result.profileId,
                          )?.preferredName ||
                          profiles.find(
                            (profile) => profile.id === result.profileId,
                          )?.name ||
                          result.profileId) +
                        ": " +
                        result.message,
                    )
                    .join("\n");
                  if (results.some((result) => result.error))
                    throw new Error(message);
                  return message;
                })
              }
            >
              Clean URLs
            </button>
            <button
              disabled={busy || hasActive || !selection.length}
              onClick={() => {
                if (
                  window.confirm(
                    "Remove red or struck-through job rows from Google Sheets and delete their generated resume and cover letter files? Files used by another job are kept.",
                  )
                )
                  void perform("", async () => {
                    const results = await window.desktop.careerRemoveRed(
                      ids,
                      selection,
                    );
                    await refresh();
                    return results
                      .map(
                        (r) =>
                          (profiles.find((p) => p.id === r.profileId)?.label ||
                            profiles.find((p) => p.id === r.profileId)
                              ?.preferredName ||
                            profiles.find((p) => p.id === r.profileId)?.name) +
                          ": " +
                          r.message,
                      )
                      .join("\n");
                  });
              }}
            >
              Remove red rows from Sheets
            </button>
            <button
              disabled={
                busy ||
                hasActive ||
                !selection.some((id) =>
                  applications.some(
                    (a) => a.id === id && a.processingStatus === "Not Valid",
                  ),
                )
              }
              onClick={() => {
                if (
                  window.confirm(
                    "Remove Not Valid jobs from Google Sheets and delete their generated resume and cover letter files? Files used by another job are kept.",
                  )
                )
                  void perform("", async () => {
                    const results = await window.desktop.careerRemoveNotValid(
                      ids,
                      selection,
                    );
                    setSelected([]);
                    await refresh();
                    return results.map((r) => r.message).join("\n");
                  });
              }}
            >
              Remove Not Valid jobs
            </button>
            <button
              disabled={busy || hasActive || !selectedRows.length}
              onClick={() => {
                if (
                  window.confirm(
                    `Delete ${selectedRows.length} selected jobs from Google Sheets and delete their generated resume and cover letter files? Files used by another job are kept.`,
                  )
                )
                  void perform("", async () => {
                    const count = await window.desktop.careerBatchRemove(
                      ids,
                      selectedRows.map((a) => a.id),
                    );
                    setSelected([]);
                    await refresh();
                    return count + " rows deleted from Google Sheets.";
                  });
              }}
            >
              Delete selected jobs ({selectedRows.length})
            </button>
          </fieldset>
        </div>
        {!rows.length && (
          <div className="native-empty">
            <h3>No jobs in this view</h3>
            <p>
              {searchAcrossDates
                ? activeSearch ? "No jobs match this search." : "Search Google Sheets to find matching jobs across dates."
                : "Choose and sync a date, or copy clipboard rows for the selected day."}
            </p>
          </div>
        )}
        {days.map((day) => (
          <div className="native-day" key={day}>
            <h3>{displayDate(day)}</h3>
            <div className="native-table-scroll">
              <table className="native-job-table">
                <thead>
                  <tr>
                    {[
                      "",
                      "Profile",
                      "Job / company",
                      "Stack",
                      "Apply status",
                      "Salary expectation",
                      "Comment",
                      "Generation status",
                      "Resume",
                      "Cover",
                      "ATS score",
                    ].map((name, index) => (
                      <th key={index} className={name === "Generation status" ? "career-job-status" : undefined}>
                        {index === 0 ? (
                          <input
                            type="checkbox"
                            aria-label="Select all filtered jobs"
                            checked={
                              rows.length > 0 &&
                              rows.every((a) => selected.includes(a.id))
                            }
                            ref={(node) => {
                              if (node)
                                node.indeterminate =
                                  rows.some((a) => selected.includes(a.id)) &&
                                  !rows.every((a) => selected.includes(a.id));
                            }}
                            onChange={(e) =>
                              setSelected(
                                e.target.checked ? rows.map((a) => a.id) : [],
                              )
                            }
                          />
                        ) : (
                          name
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible
                    .filter((a) => a.date === day)
                    .map((a) => (
                      <tr
                        key={a.id}
                        className={a.excluded ? "native-red-row" : ""}
                      >
                        <td>
                          <input
                            aria-label={
                              "Select job " + a.company + " " + a.title
                            }
                            type="checkbox"
                            checked={selected.includes(a.id)}
                            onChange={(e) =>
                              setSelected((previous) =>
                                e.target.checked
                                  ? [...previous, a.id]
                                  : previous.filter((id) => id !== a.id),
                              )
                            }
                          />
                        </td>
                        <td>
                          {profiles.find((p) => p.id === a.profileId)?.label ||
                            profiles.find((p) => p.id === a.profileId)
                              ?.preferredName ||
                            profiles.find((p) => p.id === a.profileId)?.name}
                        </td>
                        <td>
                          {isHttpsJobLink(a.url) ? (
                            <a
                              href={a.url}
                              onClick={(e) => {
                                e.preventDefault();
                                void perform("", () =>
                                  window.desktop.careerOpenUrl(a.url),
                                );
                              }}
                            >
                              {a.title}
                            </a>
                          ) : (
                            <span>{a.title}</span>
                          )}
                          <small>{a.company}</small>
                          {a.excluded && (
                            <span className="career-tag native-red-tag">
                              Red / struck through in Sheets
                            </span>
                          )}
                          {isHttpsJobLink(a.url) && (
                            <small className="career-job-url">{a.url}</small>
                          )}
                          <div className="job-call-actions">
                          <button
                            disabled={busy}
                            onClick={() =>
                              void perform("", async () => {
                                const app =
                                  await window.desktop.careerReadApplication(
                                    a.profileId,
                                    a.id,
                                  );
                                setEditing(app);
                                setEditingOriginal(app);
                                await refresh();
                              })
                            }
                          >
                            View / edit job
                          </button>
                          <button type="button" onClick={() => setCallJob(a)}>Schedule / call history</button>
                          </div>
                          <div className="job-call-rounds">{jobCalls.filter(c => c.profileId === a.profileId && c.applicationId === a.id).sort((a,b) => a.startsAt.localeCompare(b.startsAt)).map(c => <button type="button" key={c.id} className={"call-outcome " + c.outcome.toLowerCase().replaceAll(" ", "-")} title={`${c.stage}: ${c.outcome} | ${new Date(c.startsAt).toLocaleString()}`} onClick={() => setCallJob(a)}>{c.stage} | {new Date(c.startsAt).toLocaleDateString([], {month:"numeric",day:"numeric"})} | {c.outcome}</button>)}</div>
                          {!!rules.get(a.id)?.length && (
                            <small className="warning-text">
                              {rules.get(a.id)!.join("; ")}
                            </small>
                          )}
                        </td>
                        {(["stack", "status"] as const).map((field) => {
                          const profile = profiles.find(
                            (p) => p.id === a.profileId,
                          );
                          const choices =
                            field === "stack"
                              ? profile?.allowedStacks || []
                              : profile?.applyStatusOptions || applyStatuses;
                          return (
                            <td key={field}>
                              <CareerChoiceSelect
                                kind={field}
                                choices={choices}
                                placeholder={
                                  field === "stack"
                                    ? "\u2014"
                                    : "Choose status"
                                }
                                title={a[field] || (field === "stack" ? "Choose stack" : "Choose status")}
                                disabled={readOnly || busy}
                                aria-label={
                                  (field === "stack"
                                    ? "Resume type"
                                    : "Apply status") +
                                  " for " +
                                  a.company +
                                  " " +
                                  a.title
                                }
                                value={a[field]}
                                onChange={(e) => {
                                  const value = e.target.value;
                                  void perform(
                                    "Job choice saved to Google Sheets.",
                                    async () => {
                                      await window.desktop.careerSaveApplication(
                                        { ...a, [field]: value },
                                        field,
                                      );
                                      await refresh();
                                    },
                                  );
                                }}
                              ></CareerChoiceSelect>
                            </td>
                          );
                        })}
                        <td className="career-job-salary">
                          {a.salaryText ||
                            (a.salaryMin || a.salaryMax
                              ? salaryRangeLabel(a)
                              : "\u2014")}
                        </td>
                        <td className="career-job-comment">
                          {a.comment || "\u2014"}
                        </td>
                        <td className="career-job-status">
                          <div className="job-generation-status">
                            {generationStatusLines.map(step => {
                              const status = statusFor(a, step);
                              const task = generationTasks.get(a.id + ":" + step);
                              const detail = status === "Failed" || status === "Cancelled" ||
                                status === "Missing" || status === "Not Valid" ? task?.error || a.error :
                                status === "In progress" ? task?.stage : undefined;
                              return (
                                <div key={step} className="job-generation-step" title={detail || undefined}>
                                  <span>{generationStepLabels[step]}</span>
                                  <span className={"native-generation " + status.toLowerCase().replace(/\s+/g, "-")}>{status}</span>
                                </div>
                              );
                            })}
                          </div>
                        </td>
                        <td>{documentButton(a,"resume")}</td>
                        <td>{documentButton(a,"cover")}</td>
                        <td>{atsCell(a)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
        {rows.length > JOBS_PER_PAGE && (
          <div className="button-row">
            <button disabled={!page} onClick={() => setPage((p) => p - 1)}>
              Previous
            </button>
            <span>
              Page {page + 1} of {Math.ceil(rows.length / JOBS_PER_PAGE)}
            </span>
            <button
              disabled={(page + 1) * JOBS_PER_PAGE >= rows.length}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        )}
        {searchAcrossDates && hasMoreSearch && (
          <button disabled={busy} onClick={() => void searchJobs(true)}>
            Load more matches
          </button>
        )}
      </section>
      {workspaceVisible&&documentDialog&&<GeneratedDocumentDialog key={documentDialog.documentId} job={documentDialog.job} documentId={documentDialog.documentId} initialKind={documentDialog.kind} onClose={()=>setDocumentDialog(undefined)}/>}
      {workspaceVisible&&atsDialog&&<AtsAssessmentDialog key={atsDialog.documentId} job={atsDialog.job} request={atsDialog.request}
        busy={!!atsPending} evaluating={atsPending==="evaluate"} readOnly={readOnly}
        onEvaluate={()=>openAts(atsDialog.job,atsDialog.documentId,true)} onClose={()=>setAtsDialog(undefined)}/>}
      {workspaceVisible && callJob && <CallDialog title={callJob.company} subtitle={callJob.title} onClose={() => void closeCallHistory()} wide><div className="call-dialog-body"><CallCalendar profiles={profiles} job={callJob}/></div></CallDialog>}
      {editing && (
        <div className="modal-backdrop">
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Edit Google Sheet job row"
            className="modal native-profile-dialog"
            onSubmit={(e) => {
              e.preventDefault();
              if (readOnly) return;
              void perform("Job row saved to Google Sheets.", async () => {
                await window.desktop.careerSaveApplication(
                  editing,
                  undefined,
                  editingOriginal,
                );
                setEditing(undefined);
                await refresh();
              });
            }}
          >
            <h2>{readOnly ? "View Google Sheet job row" : "Edit Google Sheet job row"}</h2>
            <fieldset disabled={readOnly} className="career-readonly-controls">
            <div className="native-form-grid">
              {(["title", "company", "url", "stack"] as const).map((field) => (
                <label key={field}>
                  {
                    {
                      title: "Job title",
                      company: "Company",
                      url: "Application link",
                      stack: "Resume type",
                    }[field]
                  }
                  {field === "stack" ? (
                    <CareerChoiceSelect
                      kind="stack"
                      choices={
                        profiles.find((p) => p.id === editing.profileId)
                          ?.allowedStacks || []
                      }
                      placeholder="Choose resume type"
                      value={editing.stack}
                      onChange={(e) =>
                        setEditing({ ...editing, stack: e.target.value })
                      }
                    ></CareerChoiceSelect>
                  ) : (
                    <input
                      required={
                        field === "url" ||
                        field === "title" ||
                        field === "company"
                      }
                      value={editing[field]}
                      onChange={(e) =>
                        setEditing({ ...editing, [field]: e.target.value })
                      }
                    />
                  )}
                </label>
              ))}
              <label>
                Apply status
                <CareerChoiceSelect
                  kind="status"
                  choices={
                    profiles.find((p) => p.id === editing.profileId)
                      ?.applyStatusOptions || applyStatuses
                  }
                  placeholder="Choose apply status"
                  aria-label="Job apply status"
                  value={editing.status}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      status: e.target.value as CareerApplication["status"],
                    })
                  }
                ></CareerChoiceSelect>
              </label>
            </div>
            <label>
              Salary expectation (Salary column)
              <input
                aria-label="Job salary expectation"
                value={
                  editing.salaryText ||
                  (editing.salaryMin || editing.salaryMax
                    ? salaryRangeLabel(editing)
                    : "")
                }
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    salaryText: e.target.value,
                    ...(e.target.value ? {} : { salaryMin: 0, salaryMax: 0 }),
                  })
                }
              />
            </label>
            <label>
              Comment
              <textarea
                aria-label="Job comment"
                rows={3}
                value={editing.comment}
                onChange={(e) =>
                  setEditing({ ...editing, comment: e.target.value })
                }
              />
            </label>
            <label>
              Job description
              <textarea
                rows={8}
                value={editing.description}
                onChange={(e) =>
                  setEditing({ ...editing, description: e.target.value })
                }
              />
            </label>
            </fieldset>
            <div className="button-row">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditing(undefined)}
              >
                Cancel
              </button>
              <button className="primary" disabled={readOnly || busy} type="submit">
                Save row to Google Sheets
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
