import {useEffect,useState} from "react";
import type {AtsAssessment,CareerApplication} from "../../../../shared/career";
import {CallDialog} from "./CallDialogs";

export function AtsAssessmentDialog({job,request,busy,evaluating,readOnly,onEvaluate,onClose}:{
  job:CareerApplication;
  request:Promise<{assessment?:AtsAssessment|null;error?:string}>;
  busy:boolean;
  evaluating:boolean;
  readOnly:boolean;
  onEvaluate:()=>void;
  onClose:()=>void;
}) {
  const [assessment,setAssessment]=useState<AtsAssessment>();
  const [error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    setError("");
    void request.then(result=>{
      if(!active)return;
      if(result.assessment)setAssessment(result.assessment);
      setError(result.error||"");
    });
    return ()=>{active=false;};
  },[request]);

  return <CallDialog title="AI ATS assessment" subtitle={[job.company,job.title].filter(Boolean).join(" / ")} onClose={onClose} busy={busy} wide>
    <div className="call-dialog-body ats-review">
      {busy&&<p role="status">{evaluating?"Evaluating the resume against the job description...":"Loading saved assessment..."}</p>}
      {error&&<p role="alert" className="warning-text">{error}</p>}
      {assessment&&<>
        <div className="ats-result">
          <strong>{assessment.score}/100</strong>
          <meter aria-label="ATS score" min={0} max={100} value={assessment.score}/>
          <p>{assessment.summary}</p>
          <small>{assessment.model} · {new Date(assessment.evaluatedAt).toLocaleString()}</small>
        </div>
        {([
          ["Strengths",assessment.strengths],
          ["Gaps",assessment.gaps],
          ["Recommendations",assessment.recommendations],
        ] as const).filter(([,items])=>items.length>0).map(([label,items])=><section key={label}>
          <h3>{label}</h3><ul>{items.map((item,index)=><li key={index}>{item}</li>)}</ul>
        </section>)}
      </>}
      {!readOnly&&<div className="button-row">
        <button className="primary" disabled={busy} onClick={onEvaluate}>{assessment?"Re-evaluate":"Evaluate with AI"}</button>
        <small>Change the ATS model in Settings → AI.</small>
      </div>}
    </div>
  </CallDialog>;
}
