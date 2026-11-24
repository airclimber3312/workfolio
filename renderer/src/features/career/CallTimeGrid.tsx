import { isUntimedInterviewStage } from "../../../../shared/careerInterviewTypes";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent } from "react";
import type { CareerCall } from "../../../../shared/careerCalls";
import { profileCallColor } from "../../../../shared/careerCalls";
import type { CalendarBlock, CalendarBlockOccurrence } from "../../../../shared/careerCalendarBlocks";
import { callDayStart, callTimeCandidates, callTimeLabel, callZoneLabel, layoutCallOverlaps, shiftCallDate, zonedCallInput } from "../../../../shared/careerCallTime";

// Keep a quarter-hour readable without inflating individual meeting durations.
const HOUR_HEIGHT = 66;
const DAY_MINUTES = 1440;
const timeAtMinute = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
type GridGestureAction = { mode: "create"; anchor: number } | { mode: "resize"; call: CareerCall; top: number; height: number };
type GridGesture = GridGestureAction & { pointer: number; day: string; originY: number; originMinute: number };
type GridPreview = { day: string; top: number; height: number; label: string; start?: number; duration: number };
const minutesIn = (instant: number | string, zone: string) => {
  const wall = zonedCallInput(instant, zone);
  return Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16));
};

export function CallTimeGrid({ days, referenceDay, zones, labels, calls, blocks, colors, now, busy, onAdd, onOpen, onOpenBlock, onDay, onMove, onResize }: {
  days: string[]; referenceDay: string; zones: string[]; calls: CareerCall[]; colors: Record<string, string>; now: Date;
  blocks: CalendarBlockOccurrence[]; onOpenBlock: (block: CalendarBlock) => void;
  labels: Record<string, string>; busy: boolean;
  onAdd: (date: string, minutes: number, duration?: number) => void; onOpen: (call: CareerCall) => void; onDay: (date: string) => void;
  onMove: (call: CareerCall, date: string, minutes: number) => void;
  onResize: (call: CareerCall, duration: number) => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const [dragId, setDragId] = useState<string>();
  const [target, setTarget] = useState<{ day: string; minutes: number }>();
  const dragOffset = useRef(0), dragFinished = useRef(Number.NEGATIVE_INFINITY);
  const gesture = useRef<GridGesture | null>(null), suppressSlotClick = useRef(false);
  const [preview, setPreview] = useState<GridPreview>();
  const minuteAt = (clientY: number, column: Element) => (clientY - column.getBoundingClientRect().top) / HOUR_HEIGHT * 60;
  const startGesture = (event: PointerEvent<HTMLButtonElement>, day: string, action: GridGestureAction) => {
    if (event.button !== 0 || event.pointerType !== "mouse" || busy || gesture.current) return;
    const column = event.currentTarget.closest(".call-time-day");
    if (!column) return;
    suppressSlotClick.current = false;
    gesture.current = { pointer: event.pointerId, day, originY: event.clientY, originMinute: minuteAt(event.clientY, column), ...action };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const cancelGesture = (event: PointerEvent) => {
    if (gesture.current?.pointer !== event.pointerId) return;
    gesture.current = null;
    setPreview(undefined);
  };
  const updateGesture = (event: PointerEvent<HTMLDivElement>, finish = false) => {
    const action = gesture.current;
    if (!action || action.pointer !== event.pointerId) return;
    if (busy) { cancelGesture(event); return; }
    const minute = minuteAt(event.clientY, event.currentTarget);
    const threshold = Math.abs(event.clientY - action.originY) >= 4 || !!preview;
    let next: GridPreview | undefined;
    if (threshold && action.mode === "create") {
      const boundary = clamp(Math.round(minute / 30) * 30, 0, DAY_MINUTES);
      const start = Math.min(action.anchor, boundary);
      const end = Math.max(start + 30, action.anchor, boundary);
      next = { day: action.day, start, duration: end - start, top: start / 60 * HOUR_HEIGHT,
        height: (end - start) / 60 * HOUR_HEIGHT, label: `${timeAtMinute(start)} – ${timeAtMinute(end)}` };
    } else if (threshold && action.mode === "resize") {
      const amount = Math.round((minute - action.originMinute) / 15) * 15;
      const duration = clamp(action.call.duration + amount, Math.min(action.call.duration, 15), DAY_MINUTES);
      const height = action.height + (duration - action.call.duration) / 60 * HOUR_HEIGHT;
      next = { day: action.day, duration, top: action.top, height: clamp(height, 4, DAY_MINUTES / 60 * HOUR_HEIGHT - action.top), label: `${duration} min` };
    }
    if (!finish) { setPreview(next); return; }
    gesture.current = null;
    setPreview(undefined);
    if (!next) return;
    if (action.mode === "create" && next.start !== undefined) {
      suppressSlotClick.current = true;
      onAdd(action.day, next.start, next.duration);
    } else if (action.mode === "resize" && next.duration !== action.call.duration) onResize(action.call, next.duration);
  };
  const zone = zones[0], daySignature = days.join(",");
  const dragging = calls.find(call => call.id === dragId);
  const dropTarget = (event: DragEvent<HTMLDivElement>, day: string) => ({
    day, minutes: Math.max(0, Math.min(1425, Math.round(((event.clientY - event.currentTarget.getBoundingClientRect().top - dragOffset.current) / HOUR_HEIGHT * 60) / 15) * 15)),
  });
  const today = zonedCallInput(now, zone).slice(0, 10);
  const blocksById = useMemo(() => new Map(blocks.map(block => [block.id, block])), [blocks]);
  const callsById = useMemo(() => new Map(calls.map(call => [call.id, call])), [calls]);
  const columns = useMemo(() => days.map(day => {
    const start = callDayStart(day, zone), end = callDayStart(shiftCallDate(day, 1), zone);
    const bounds = (id: string, a: number, b: number) => {
      if (a >= end || b <= start) return [];
      const top = a < start ? 0 : minutesIn(a, zone) / 60 * HOUR_HEIGHT;
      const bottom = b >= end ? 24 * HOUR_HEIGHT : minutesIn(b, zone) / 60 * HOUR_HEIGHT;
      const visibleBottom = bottom > top ? bottom : top + (Math.min(b, end) - Math.max(a, start)) / 3600000 * HOUR_HEIGHT;
      return [{ id, top, bottom: Math.min(24 * HOUR_HEIGHT, Math.max(top + 1, visibleBottom)) }];
    };
    const placements = calls.flatMap(call => {
      if (isUntimedInterviewStage(call.stage)) return [];
      const time = Date.parse(call.startsAt);
      return bounds(call.id, time, time + call.duration * 60000);
    }).concat(blocks.flatMap(block => bounds(block.id, block.start, block.end)));
    return { day, end, placements: layoutCallOverlaps(placements), dst: end - start !== 86400000 };
  }), [daySignature, calls, blocks, zone]);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = HOUR_HEIGHT * 7;
  }, [daySignature, zone]);
  const style = { "--call-axis-count": zones.length, "--call-day-count": days.length } as CSSProperties;
  return <div className="call-time-scroll" ref={scroll} style={style} aria-label="Hourly interview calendar">
    <div className="call-time-canvas">
      <div className="call-time-head">
        <div className="call-axis-head">{zones.map(z => <span key={z} title={`${labels[z] || callZoneLabel(z)} · ${z} · hourly labels for ${referenceDay}`}><b>{labels[z] || callZoneLabel(z)}</b>{labels[z] && <small>{callZoneLabel(z)}</small>}</span>)}</div>
        {columns.map(({ day, dst }) => <button type="button" key={day} className={`call-date-head ${day === today ? "is-today" : ""}`} onClick={() => onDay(day)} title={`Open ${day} in day view${dst ? ". Daylight saving changes on this date." : ""}`}>
          <span>{new Date(day + "T12:00:00Z").toLocaleDateString([], { weekday: "short", timeZone: "UTC" })}</span><b>{Number(day.slice(8))}</b>{dst && <small>DST</small>}
        </button>)}
      </div>
      <div className="call-time-body">
        <div className="call-time-axes">{zones.map(z => <div className="call-time-axis" key={z}>{Array.from({ length: 24 }, (_, hour) => {
          const candidates = callTimeCandidates(`${referenceDay}T${String(hour).padStart(2, "0")}:00`, zone);
          const instant = candidates[0];
          const day = instant ? zonedCallInput(instant, z).slice(0, 10) : referenceDay;
          const offset = day < referenceDay ? "−1d" : day > referenceDay ? "+1d" : "";
          return <div key={hour} style={{ height: HOUR_HEIGHT }} title={`${referenceDay} ${hour}:00 ${zone}`}><span>{instant ? callTimeLabel(instant, z) : "Skipped"}</span>{offset && <small>{offset}</small>}</div>;
        })}</div>)}</div>
        {columns.map(({ day, end, placements }) => <div className={`call-time-day ${day === today ? "is-today" : ""}`} key={day} style={{ height: HOUR_HEIGHT * 24 }}
          onPointerMove={event => updateGesture(event)} onPointerUp={event => updateGesture(event, true)}
          onPointerCancel={cancelGesture} onLostPointerCapture={cancelGesture} onDragOver={event => {
          if (!dragging || busy) return;
          event.preventDefault(); event.dataTransfer.dropEffect = "move";
          setTarget(dropTarget(event, day));
          const element = scroll.current;
          if (element) {
            const rect = element.getBoundingClientRect();
            if (event.clientY > rect.bottom - 35) element.scrollTop += 16;
            else if (event.clientY < rect.top + 85) element.scrollTop -= 16;
            if (event.clientX > rect.right - 25) element.scrollLeft += 16;
            else if (event.clientX < rect.left + zones.length * 48 + 20) element.scrollLeft -= 16;
          }
        }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget(undefined); }} onDrop={event => {
          if (!dragging || busy) return;
          event.preventDefault();
          const next = dropTarget(event, day);
          onMove(dragging, next.day, next.minutes); setDragId(undefined); setTarget(undefined); dragFinished.current = performance.now();
        }}>
          {Array.from({ length: 48 }, (_, slot) => <button type="button" key={slot} className={`call-time-slot ${slot % 2 ? "half-hour" : ""}`}
            style={{ top: slot * HOUR_HEIGHT / 2, height: HOUR_HEIGHT / 2 }} aria-label={`Schedule interview ${day} ${timeAtMinute(slot * 30)} ${zone}`}
            onPointerDown={event => startGesture(event, day, { mode: "create", anchor: slot * 30 })}
            onClick={event => {
              if (event.detail > 0 && suppressSlotClick.current) { suppressSlotClick.current = false; return; }
              onAdd(day, slot * 30);
            }}/>)}
          {placements.map(place => {
            const occurrence = blocksById.get(place.id);
            const height = place.bottom - place.top;
            const placement = { top: place.top, height, left: `calc(${place.lane / place.lanes * 100}% + 2px)`, width: `calc(${100 / place.lanes}% - 4px)` };
            if (occurrence) return <button type="button" key={place.id} className={`call-timed-event call-calendar-block${height < 31 ? " call-block-single-line" : ""}`}
              aria-label={`Blocked: ${occurrence.block.title}`} title={`Blocked: ${occurrence.block.title}\n${callTimeLabel(occurrence.start, zone)} – ${callTimeLabel(occurrence.end, zone)}`}
              style={{ ...placement, "--call-profile-color": profileCallColor(occurrence.block.profileId, colors) } as CSSProperties}
              onClick={() => onOpenBlock(occurrence.block)}>
              <strong>{occurrence.block.title}</strong>
              {height >= 31 && <span className="call-timed-stage">Blocked · {callTimeLabel(occurrence.start, zone)} – {callTimeLabel(occurrence.end, zone)}</span>}
            </button>;
            const call = callsById.get(place.id)!;
            const color = profileCallColor(call.profileId, colors);
            const endsToday = Date.parse(call.startsAt) + call.duration * 60000 <= end;
            return <div key={place.id}>
              <button type="button" draggable={!busy && call.outcome === "Scheduled"} onDragStart={event => {
              dragOffset.current = event.clientY - event.currentTarget.getBoundingClientRect().top;
              event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", call.id); setDragId(call.id);
            }} onDragEnd={() => { setDragId(undefined); setTarget(undefined); dragFinished.current = performance.now(); }} className={`call-timed-event ${height < 46 ? "compact" : ""} ${height < 26 ? "short" : ""} ${dragId === call.id ? "is-dragging" : ""}`} style={{ ...placement, "--call-profile-color": color } as CSSProperties} onClick={() => { if (performance.now() - dragFinished.current > 250) onOpen(call); }} title={`${call.company} · ${call.title}\n${call.stage} · ${call.outcome}\n${callTimeLabel(call.startsAt, zone, true)} – ${callTimeLabel(new Date(new Date(call.startsAt).getTime() + call.duration * 60000), zone, true)}\n${zones.slice(1).map(z => `${callTimeLabel(call.startsAt, z)} ${labels[z] || callZoneLabel(z)}`).join(" · ")}${call.outcome === "Scheduled" ? "\nDrag to reschedule (15-minute steps)" : ""}`}>
              <span className="call-timed-top"><time>{callTimeLabel(call.startsAt, zone)}</time><i className={`call-status-dot ${call.outcome.toLowerCase().replaceAll(" ", "-")}`} role="img" aria-label={call.outcome}/></span>
              <strong>{call.company}</strong><span className="call-timed-stage">{call.stage} · {call.outcome}</span>
              </button>
              {!busy && call.outcome === "Scheduled" && endsToday && <button type="button" className="call-resize-handle"
                style={{ top: Math.max(place.top, place.bottom - 8), height: Math.min(height, 8), left: placement.left, width: placement.width, "--call-profile-color": color } as CSSProperties}
                aria-label={`Resize interview ${call.company}`} title="Drag to change duration in 15-minute steps"
                onPointerDown={event => startGesture(event, day, { mode: "resize", call, top: place.top, height })}
                onKeyDown={event => {
                  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                  event.preventDefault();
                  const duration = clamp(call.duration + (event.key === "ArrowDown" ? 15 : -15), Math.min(call.duration, 15), DAY_MINUTES);
                  if (duration !== call.duration) onResize(call, duration);
                }}/>}
            </div>;
          })}
          {preview?.day === day && <div className="call-drop-preview" style={{ top: preview.top, height: preview.height }}><span>{preview.label}</span></div>}
          {dragging && target?.day === day && <div className="call-drop-preview" style={{ top: target.minutes / 60 * HOUR_HEIGHT, height: Math.min(dragging.duration, 1440 - target.minutes) / 60 * HOUR_HEIGHT }}><span>{String(Math.floor(target.minutes / 60)).padStart(2, "0")}:{String(target.minutes % 60).padStart(2, "0")}</span></div>}
          {day === today && <div className="call-now-line" style={{ top: minutesIn(now.getTime(), zone) / 60 * HOUR_HEIGHT }}><i/><span className="sr-only">Current time {callTimeLabel(now, zone)}</span></div>}
        </div>)}
      </div>
    </div>
  </div>;
}
