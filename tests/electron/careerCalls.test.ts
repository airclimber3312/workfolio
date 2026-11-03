import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { calendarDays, callSchema, callCalendarSchema } from "../../shared/careerCalls";
import { callDayStart, callTimeCandidates, callTimeToIso, layoutCallOverlaps, zonedCallInput } from "../../shared/careerCallTime";
it("accepts historical and scheduled rounds while rejecting unsafe links and invalid times", () => {
  const call = { id: randomUUID(), profileId: randomUUID(), applicationId: randomUUID(), company:"Example", stage:"Technical 2", startsAt:"2026-11-03T09:00:00-08:00", duration:60, outcome:"Passed" };
  expect(callSchema.parse(call).outcome).toBe("Passed");
  expect(callSchema.safeParse({...call, startsAt:"not a date"}).success).toBe(false);
  expect(callSchema.safeParse({...call, duration:0}).success).toBe(false);
  expect(callSchema.safeParse({...call, meetingUrl:"javascript:alert(1)"}).success).toBe(false);
  expect(callCalendarSchema.parse({}).calls).toEqual([]);
});
it("lays out complete local calendar weeks across month and year boundaries", () => {
  const month = calendarDays(new Date(2026,10,3),"Month");
  expect(month).toHaveLength(42);
  expect(month[0].getDay()).toBe(0);
  expect(month.filter(d=>d.getMonth()===10)).toHaveLength(30);
  const week=calendarDays(new Date(2027,0,1),"Week");
  expect(week[0].getFullYear()).toBe(2026);
  expect(week[6].getFullYear()).toBe(2027);
});
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkspaceDatabase } from '../../electron/infrastructure/database';
import { careerBackup, restoreCareer } from '../../electron/features/career/backup';
it('preserves local calls and profile colors through backup restore without a Google connection',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-calls-'));
  const db=new WorkspaceDatabase(root);
  try {
    const id=randomUUID();
    const value=callCalendarSchema.parse({calls:[{id:randomUUID(),profileId:id,company:'Example',stage:'HR',startsAt:'2026-11-03T17:00:00Z',duration:30,outcome:'Passed',timezone:'America/Los_Angeles'}],colors:{[id]:'#7c3aed'},preferences:{timezones:['America/Los_Angeles','America/New_York','Asia/Tokyo']}});
    db.connection.prepare("INSERT INTO career_settings(key,data) VALUES('call-calendar',?)").run(JSON.stringify(value));
    const backup=careerBackup(db);
    db.connection.prepare("DELETE FROM career_settings WHERE key='call-calendar'").run();
    restoreCareer(db,backup);
    const row=db.connection.prepare("SELECT data FROM career_settings WHERE key='call-calendar'").get();
    expect(JSON.parse(String(row?.data))).toEqual(value);
  } finally {db.close();fs.rmSync(root,{recursive:true,force:true});}
});

it("converts interview wall times independently of the computer timezone and handles date boundaries", () => {
  expect(callTimeToIso("2026-11-03T09:00", "America/Los_Angeles")).toBe("2026-11-03T17:00:00.000Z");
  expect(zonedCallInput("2026-11-03T17:00:00Z", "Asia/Tokyo")).toBe("2026-11-04T02:00");
  expect(callTimeToIso("2026-11-04T02:00", "Asia/Tokyo")).toBe("2026-11-03T17:00:00.000Z");
  expect(callTimeToIso("2026-11-03T09:15", "Asia/Kolkata")).toBe("2026-11-03T03:45:00.000Z");
  expect(new Date(callDayStart("2026-11-03", "America/Los_Angeles")).toISOString()).toBe("2026-11-03T08:00:00.000Z");
});

it("rejects skipped DST times and preserves the selected occurrence of a repeated hour", () => {
  expect(callTimeCandidates("2026-03-08T02:30", "America/Los_Angeles")).toEqual([]);
  expect(() => callTimeToIso("2026-03-08T02:30", "America/Los_Angeles")).toThrow("does not exist");
  const repeated = callTimeCandidates("2026-11-01T01:30", "America/Los_Angeles");
  expect(repeated).toEqual(["2026-11-01T08:30:00.000Z", "2026-11-01T09:30:00.000Z"]);
  expect(callTimeToIso("2026-11-01T01:30", "America/Los_Angeles", repeated[1])).toBe(repeated[1]);
  expect(callDayStart("2026-11-02", "America/Los_Angeles") - callDayStart("2026-11-01", "America/Los_Angeles")).toBe(25 * 3600000);
  expect(callDayStart("2026-03-09", "America/Los_Angeles") - callDayStart("2026-03-08", "America/Los_Angeles")).toBe(23 * 3600000);
});

it("keeps overlapping interviews side by side while giving isolated events the full day width", () => {
  const result = layoutCallOverlaps([{id:"a",top:100,bottom:150},{id:"b",top:120,bottom:200},{id:"c",top:160,bottom:190},{id:"d",top:200,bottom:240}]);
  expect(result.map(x => [x.id, x.lane, x.lanes])).toEqual([["a",0,2],["b",1,2],["c",0,2],["d",0,1]]);
});

it("gives back-to-back calls full width even when their minimum card heights would overlap", () => {
  const result = layoutCallOverlaps([
    { id: "first", top: 572, bottom: 597, overlapBottom: 594 },
    { id: "second", top: 594, bottom: 619, overlapBottom: 616 },
    { id: "short", top: 616, bottom: 641, overlapBottom: 620 },
    { id: "next", top: 620, bottom: 645, overlapBottom: 624 },
  ]);
  expect(result.map(item => [item.id, item.lane, item.lanes])).toEqual([["first", 0, 1], ["second", 0, 1], ["short", 0, 1], ["next", 0, 1]]);
  expect(result[0].bottom).toBe(result[1].top);
  expect(result[1].bottom).toBe(result[2].top);
  expect(result[2].bottom).toBe(result[3].top);
  expect(result[3].bottom).toBe(645);
});

it("continues to split genuinely overlapping calls, including repeated-hour visual collisions", () => {
  const result = layoutCallOverlaps([
    { id: "first", top: 572, bottom: 597, overlapBottom: 594 },
    { id: "overlap", top: 593, bottom: 618, overlapBottom: 616 },
  ]);
  expect(result.map(item => item.lanes)).toEqual([2, 2]);
  const repeatedHour = layoutCallOverlaps([
    { id: "before", top: 44, bottom: 69, overlapBottom: 69 },
    { id: "after", top: 44, bottom: 69, overlapBottom: 69 },
  ]);
  expect(repeatedHour.map(item => item.lanes)).toEqual([2, 2]);
});

it("validates timezone preferences without accepting duplicate columns or changing old saved calls", () => {
  expect(callCalendarSchema.parse({}).preferences.timezones).toEqual([]);
  expect(callCalendarSchema.safeParse({preferences:{timezones:["not-a-zone"]}}).success).toBe(false);
  expect(callCalendarSchema.safeParse({preferences:{timezones:["UTC","UTC"]}}).success).toBe(false);
});
