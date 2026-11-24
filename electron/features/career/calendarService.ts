import { z } from "zod";
import type { WorkspaceDatabase } from "../../infrastructure/database";
import { CareerRepository } from "./repository";
import { callCalendarSchema, callCalendarPreferencesSchema, callSaveOptionsSchema, callSchema } from "../../../shared/careerCalls";
import { calendarBlockConflict, calendarBlockSchema } from "../../../shared/careerCalendarBlocks";
import { callReminderSettingsSchema } from "../../../shared/careerCallReminders";
import { interviewJobContext, interviewReminderPayload } from "./reminderData";
import { applyCallOutcomeRules, callOutcomeAtTime, callOutcomeRulesSchema, passPreviousCallRounds } from "../../../shared/careerCallOutcomes";
import { canScheduleNextRound, deleteInterviewCalls, insertPreviousInterviewCall, placeInterviewCall } from "../../../shared/careerInterviewFlow";
import { canAddUntimedStep, interviewStages, isUntimedInterviewStage } from "../../../shared/careerInterviewTypes";

type Handle = (channel: string, callback: (...args: any[]) => unknown) => void;
export const calendarReadChannels = new Set(["career:calls:profiles", "career:calls:read", "career:calls:job-context", "career:calls:reminder-snapshot", "career:calls:reminder-payload"]);
export function isCalendarDatabaseBusy(error: unknown) {
  const value = error as { errcode?: number; code?: string };
  return value.errcode === 5 || value.errcode === 6 || value.code === "SQLITE_BUSY" || value.code === "SQLITE_LOCKED";
}

/** Queue writes in order, yielding to profile/calendar reads during SQLite contention. */
export function createCalendarDispatcher(handlers: Map<string, (...args: any[]) => any>) {
  let writes = Promise.resolve();
  return async (channel: string, args: any[]) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error("Unknown calendar operation.");
    if (calendarReadChannels.has(channel)) return handler(...args);
    const result = writes.then(async () => {
      const deadline = Date.now() + 10000;
      while (true) {
        try { return handler(...args); }
        catch (error) {
          if (!isCalendarDatabaseBusy(error) || Date.now() >= deadline) throw error;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      }
    });
    writes = result.then(() => {}, () => {});
    return result;
  };
}

/** Local calendar operations never load credentials or make Sheets/AI requests. */
export function registerInterviewCalendar(handle: Handle, db: WorkspaceDatabase, repo = new CareerRepository(db)) {
  const uuid = z.string().uuid();
  handle("career:calls:profiles", () => repo.profiles());
  const readCallCalendar = () => callCalendarSchema.parse(JSON.parse(String(db.connection.prepare("SELECT data FROM career_settings WHERE key='call-calendar'").get()?.data || "{}")));
  const writeCallCalendar = (value: unknown) => db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('call-calendar',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data").run(JSON.stringify(callCalendarSchema.parse(value)));
  const maintained = (data: ReturnType<typeof readCallCalendar>) => {
    let stacksUpdated = false;
    const stacks = new Map<string, string>();
    for (const call of data.calls) {
      if (call.resumeStack !== undefined || !call.applicationId) continue;
      const key = `${call.profileId}:${call.applicationId}`;
      if (!stacks.has(key)) {
        try { stacks.set(key, repo.application(call.profileId, call.applicationId).stack); }
        catch { stacks.set(key, ""); }
      }
      if (stacks.get(key)) { call.resumeStack = stacks.get(key); stacksUpdated = true; }
    }
    const next = applyCallOutcomeRules(data, Date.now());
    return { data: next, changed: next !== data || stacksUpdated };
  };
  const maintainCallCalendar = () => {
    const snapshot = maintained(readCallCalendar());
    if (!snapshot.changed) return snapshot.data;
    try {
      return db.transaction(() => {
        const latest = maintained(readCallCalendar());
        if (latest.changed) writeCallCalendar(latest.data);
        return latest.data;
      });
    } catch (error) {
      // WAL readers can display current outcomes while a sheet import owns the
      // writer lock. Persist maintenance on the next refresh instead of waiting.
      if (isCalendarDatabaseBusy(error)) return snapshot.data;
      throw error;
    }
  };
  handle("career:calls:read", () => maintainCallCalendar());
  handle("career:calls:block:save", input => db.transaction(() => {
    const block = calendarBlockSchema.parse(input), data = readCallCalendar();
    if (!data.guestProfiles.some(profile => profile.id === block.profileId)) repo.profile(block.profileId);
    writeCallCalendar({ ...data, blocks: [...data.blocks.filter(item => item.id !== block.id), block] });
  }));
  handle("career:calls:block:delete", input => db.transaction(() => {
    const id = uuid.parse(input), data = readCallCalendar();
    writeCallCalendar({ ...data, blocks: data.blocks.filter(item => item.id !== id) });
  }));
  handle("career:calls:job-context", (profile, application) => interviewJobContext(repo, uuid.parse(profile), uuid.parse(application)));
  handle("career:calls:settings", input => db.transaction(() => {
    const value = z.object({ reminders: callReminderSettingsSchema, outcomeRules: callOutcomeRulesSchema }).strict().parse(input);
    writeCallCalendar({ ...readCallCalendar(), ...value });
  }));
  handle("career:calls:reminder-snapshot", () => {
    const data = maintainCallCalendar(), now = Date.now();
    return { settings: data.reminders, calls: data.calls.filter(call => !isUntimedInterviewStage(call.stage) && Date.parse(call.startsAt) >= now - 86400000 && Date.parse(call.startsAt) <= now + 7 * 86400000) };
  });
  handle("career:calls:reminder-payload", value => interviewReminderPayload(readCallCalendar(), repo, value === undefined ? undefined : uuid.parse(value)));
  handle("career:calls:reminder-settings", input => db.transaction(() => {
    const reminders = callReminderSettingsSchema.parse(input);
    writeCallCalendar({ ...readCallCalendar(), reminders });
  }));
  handle("career:calls:outcome-rules", input => db.transaction(() => {
    const outcomeRules = callOutcomeRulesSchema.parse(input);
    writeCallCalendar({ ...readCallCalendar(), outcomeRules });
  }));
  handle("career:calls:preferences", input => db.transaction(() => {
    const preferences = callCalendarPreferencesSchema.parse(input);
    writeCallCalendar({ ...readCallCalendar(), preferences });
  }));
  handle("career:calls:save", (input, options) => db.transaction(() => {
    const { beforeCallId, relativeToCallId } = callSaveOptionsSchema.optional().parse(options) || {};
    const call = callSchema.parse(input);
    const data = readCallCalendar();
    const existing = data.calls.find(c => c.id === call.id);
    if (!beforeCallId && !relativeToCallId && call.previousCallId && (!existing || existing.previousCallId !== call.previousCallId)) {
      const previous = data.calls.find(item => item.id === call.previousCallId);
      if (!previous || previous.profileId !== call.profileId) throw new Error("Choose a previous round from the same profile.");
      if (previous.stage === "Offer") throw new Error("Offer is the final step. No further steps can be added after it.");
      if (!canScheduleNextRound(previous)) throw new Error("A next round cannot be scheduled after a Failed or No show call. Update the previous outcome first.");
      if (!isUntimedInterviewStage(call.stage) && Date.parse(call.startsAt) < Date.parse(previous.startsAt) + previous.duration * 60000) throw new Error("A next call must start after the previous interview ends.");
    }
    if (!interviewStages.includes(call.stage) && (!existing || existing.stage !== call.stage)) throw new Error("Choose an interview type from the list.");
    if (isUntimedInterviewStage(call.stage)) {
      if (!relativeToCallId && (!existing || !isUntimedInterviewStage(existing.stage) || existing.stage !== call.stage || existing.previousCallId !== call.previousCallId || existing.profileId !== call.profileId) && !canAddUntimedStep(call.previousCallId, call.profileId, data.calls)) throw new Error("Reference and Offer can only be added after a past interview. Open that call and choose Add call / step.");
      call.recordedAt = existing?.recordedAt || new Date(Date.now()).toISOString();
    }
    if (existing?.applicationId && existing.profileId !== call.profileId) throw new Error("The profile is set by the linked job. Only manually added interviews can move to another profile.");
    const careerProfile = repo.profiles().find(profile => profile.id === call.profileId);
    if (!careerProfile) {
      if (call.applicationId) throw new Error("Choose the career profile that owns this job.");
      let guest = data.guestProfiles.find(profile => profile.id === call.profileId);
      if (!guest && call.profileName) {
        guest = data.guestProfiles.find(profile => profile.name.toLocaleLowerCase() === call.profileName!.toLocaleLowerCase());
        if (!guest) { guest = { id: call.profileId, name: call.profileName }; data.guestProfiles.push(guest); }
      }
      if (!guest) throw new Error("Choose a profile or enter a profile name.");
      call.profileId = guest.id; call.profileName = guest.name;
    } else delete call.profileName;
    call.outcome = callOutcomeAtTime(call);
    if (call.outcome === "Scheduled" && (existing?.outcome !== "Scheduled" || existing.profileId !== call.profileId ||
        Date.parse(existing.startsAt) !== Date.parse(call.startsAt) || existing.duration !== call.duration)) {
      const conflict = calendarBlockConflict(data.blocks, call.profileId, call.startsAt, call.duration);
      if (conflict) throw new Error(`This interview overlaps the calendar block “${conflict.block.title}”. Choose another time.`);
    }
    if (call.outcome !== "Failed") delete call.autoFailed;
    if (call.applicationId && (!call.jobDescription || !call.jobUrl)) {
      try {
        const job = repo.application(call.profileId, call.applicationId);
        call.jobDescription ||= job.description;
        if (job.url.length <= 4000 && /^https?:\/\//i.test(job.url) && z.string().url().safeParse(job.url).success) call.jobUrl ||= job.url;
      } catch { /* The call remains editable after its original job is removed. */ }
    }
    if (call.applicationId && (!call.resumeText || !call.resumeUrl || !call.salaryExpectation || call.resumeStack === undefined)) {
      const context = interviewJobContext(repo, call.profileId, call.applicationId);
      call.resumeText ||= context.resumeText; call.resumeUrl ||= context.resumeUrl; call.salaryExpectation ||= context.salaryExpectation;
      call.resumeStack ??= context.resumeStack;
    }
    const previousRounds = existing || beforeCallId || relativeToCallId ? data.calls : passPreviousCallRounds(data.calls, call);
    if (relativeToCallId) {
      const placed = placeInterviewCall(data.calls, call, relativeToCallId);
      writeCallCalendar({ ...data, calls: placed.next ? placed.calls : passPreviousCallRounds(placed.calls, placed.inserted) });
      return;
    }
    writeCallCalendar({...data, calls: beforeCallId ? insertPreviousInterviewCall(data.calls, call, beforeCallId) : [...previousRounds.filter(c => c.id !== call.id), call]});
  }));
  handle("career:calls:delete", input => db.transaction(() => {
    const id = uuid.parse(input), data = readCallCalendar();
    writeCallCalendar({...data, calls: deleteInterviewCalls(data.calls, new Set([id]))});
  }));
  handle("career:calls:delete-many", input => db.transaction(() => {
    const ids = new Set(z.array(uuid).min(1).max(50000).parse(input));
    const data = readCallCalendar();
    const calls = deleteInterviewCalls(data.calls, ids);
    writeCallCalendar({ ...data, calls });
    return data.calls.length - calls.length;
  }));
  handle("career:calls:delete-profile", input => db.transaction(() => {
    const id = uuid.parse(input), data = readCallCalendar();
    if (repo.profiles().some(profile => profile.id === id) || !data.guestProfiles.some(profile => profile.id === id)) throw new Error("Only calendar-only profiles can be deleted here.");
    const calls = data.calls.filter(call => call.profileId !== id);
    const colors = { ...data.colors }; delete colors[id];
    writeCallCalendar({ ...data, calls, colors, blocks: data.blocks.filter(block => block.profileId !== id), guestProfiles: data.guestProfiles.filter(profile => profile.id !== id) });
    return data.calls.length - calls.length;
  }));
  handle("career:calls:color", (input, value) => db.transaction(() => {
    const id = uuid.parse(input), data = readCallCalendar();
    if (!data.guestProfiles.some(profile => profile.id === id)) repo.profile(id);
    const color = z.string().regex(/^#[0-9a-f]{6}$/i).parse(value);
    writeCallCalendar({...data, colors: {...data.colors, [id]: color}});
  }));
}
