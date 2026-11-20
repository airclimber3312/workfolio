import { useEffect, useId, useRef, useState } from "react";
import { callOutcomes, type CareerCall } from "../../../../shared/careerCalls";
import { interviewChartScale, interviewStats } from "../../../../shared/careerInterviewFlow";

function labelLines(label: string) {
  const words = label.split(/\s+/), lines = [""];
  for (const word of words) {
    if (lines[lines.length - 1] && (lines[lines.length - 1] + " " + word).length > 17 && lines.length < 2) lines.push(word);
    else lines[lines.length - 1] += (lines[lines.length - 1] ? " " : "") + word;
  }
  return lines.map(line => line.length > 19 ? line.slice(0, 18) + "…" : line);
}

export function InterviewXYChart({ categories, axisLabel, label, now, onSelect }: {
  categories: { key: string; label: string; calls: CareerCall[] }[];
  axisLabel: string; label: string; now: number; onSelect: (key: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null), id = useId().replaceAll(":", "");
  const [active,setActive]=useState<string>();
  const [availableWidth, setAvailableWidth] = useState(600);
  useEffect(() => {
    const observer = new ResizeObserver(entries => setAvailableWidth(Math.floor(entries[0].contentRect.width)));
    if (container.current) observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const width = Math.max(availableWidth, categories.length * 96 + 78, 340), height = 310;
  const left = 54, right = 18, top = 22, bottom = 234, plotHeight = bottom - top;
  const slot = (width - left - right) / categories.length, barWidth = Math.min(56, slot * .55);
  const current=categories.find(category=>category.key===active);
  const scale = interviewChartScale(Math.max(0, ...categories.map(category => category.calls.length)));
  return <div ref={container} className="interview-comparison-chart interview-xy-chart" role="group" aria-label={label}>
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`X axis: ${axisLabel}. Y axis: number of interview steps.`}>
      {scale.ticks.map(tick => {
        const y = bottom - tick / scale.max * plotHeight;
        return <g key={tick} aria-hidden="true"><line className="interview-chart-grid" x1={left} x2={width - right} y1={y} y2={y}/><text className="interview-chart-tick" x={left - 10} y={y + 3} textAnchor="end">{tick}</text></g>;
      })}
      <path className="interview-chart-axes" d={`M${left},${top} V${bottom} H${width - right}`} fill="none"/>
      <text className="interview-chart-axis-title" transform={`translate(13 ${(top + bottom) / 2}) rotate(-90)`} textAnchor="middle">Steps</text>
      <text className="interview-chart-axis-title" x={(left + width - right) / 2} y={height - 8} textAnchor="middle">{axisLabel}</text>
      {categories.map((category, index) => {
        const stats = interviewStats(category.calls, now), center = left + slot * (index + .5), x = center - barWidth / 2;
        const counts = callOutcomes.map(outcome => ({ outcome, count: category.calls.filter(call => call.outcome === outcome).length })).filter(item => item.count);
        const barHeight = category.calls.length / scale.max * plotHeight, y = bottom - barHeight;
        const description = `${category.label}: ${category.calls.length} steps. ${counts.map(item => `${item.outcome}: ${item.count}`).join(", ")}. ${stats.passRate === null ? "No decided results" : `Pass rate: ${stats.passRate}%`}. Select to filter.`;
        let accumulated = 0;
        return <g key={category.key} className="interview-xy-column" role="button" tabIndex={0} aria-label={description} onFocus={()=>setActive(category.key)} onBlur={()=>setActive(undefined)} onMouseEnter={()=>setActive(category.key)} onMouseLeave={()=>setActive(undefined)} onClick={() => onSelect(category.key)} onKeyDown={event => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(category.key); }
        }}>
          <title>{description}</title>
          <defs><clipPath id={`${id}-${index}`}><rect x={x} y={y} width={barWidth} height={barHeight} rx={7}/></clipPath></defs>
          <rect className="interview-chart-hit-area" x={left + slot * index} y={top} width={slot} height={height - top - 26}/>
          <g clipPath={`url(#${id}-${index})`}>{counts.map(({ outcome, count }) => {
            accumulated += count;
            return <rect key={outcome} data-outcome={outcome} className={`interview-chart-segment ${outcome.toLowerCase().replaceAll(" ", "-")}`} x={x} y={bottom - accumulated / scale.max * plotHeight} width={barWidth} height={count / scale.max * plotHeight}/>;
          })}</g>
          <text className="interview-chart-value" x={center} y={y - 7} textAnchor="middle" aria-hidden="true">{category.calls.length}</text>
          <line className="interview-chart-axes" x1={center} x2={center} y1={bottom} y2={bottom + 4}/>
          <text className="interview-chart-category" x={center} y={bottom + 19} textAnchor="middle" aria-hidden="true">{labelLines(category.label).map((line, lineIndex) => <tspan key={lineIndex} x={center} dy={lineIndex ? 13 : 0}>{line}</tspan>)}</text>
        </g>;
      })}
    </svg>
    <div className="interview-chart-caption">
      {current?<><strong>{current.label}</strong>{callOutcomes.map(outcome=>{
        const count=current.calls.filter(call=>call.outcome===outcome).length;
        return count?<span key={outcome}><i className={`call-status-dot ${outcome.toLowerCase().replaceAll(" ","-")}`}/>{outcome} <b>{count}</b></span>:null;
      })}</>:<small>Focus or hover over a bar to see outcome counts.</small>}
    </div>
  </div>;
}
