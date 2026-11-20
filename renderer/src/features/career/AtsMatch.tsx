import {useEffect,useState} from 'react';
import DOMPurify from 'dompurify';

const commonWords=new Set('about across also and are based been both can company could day does each for from good great have here how into job join looking make more most new of our out other over part people preferred provide related role seeking should skills strong team than that the their them then these they this those through time using very want well what when where which while who will with work working would year years you your ability responsibilities requirements experience requirements qualifications required minimum opportunity environment employer benefits salary apply position including'.split(' '));
const terms=(value:string)=>value.toLowerCase().match(/[a-z0-9][a-z0-9]*(?:[+#]+|[.-][a-z0-9]+)*/g)?.filter(word=>word.length>=2&&!commonWords.has(word)&&/[a-z]/.test(word))??[];

export function resumePlainText(html:string) {
  const fragment=DOMPurify.sanitize(html,{RETURN_DOM_FRAGMENT:true,FORBID_TAGS:['style','script','iframe','img','audio','video','link']});
  for(const element of fragment.querySelectorAll('p,li,td,h1,h2,h3,h4,section,div,br'))element.append(' ');
  return fragment.textContent?.replace(/\s+/g,' ').trim()??'';
}

export function AtsMatch({resume='',job=''}:{resume?:string;job?:string}) {
  const [resumeText,setResumeText]=useState(resume),[jobText,setJobText]=useState(job);
  const [result,setResult]=useState<{matched:string[];missing:string[]}>();
  useEffect(()=>{setResumeText(resume);setJobText(job);setResult(undefined);},[resume,job]);
  const score=()=>{
    const words=new Set(terms(resumeText));
    const frequency=new Map<string,number>();
    for(const word of terms(jobText))frequency.set(word,(frequency.get(word)??0)+1);
    const keywords=[...frequency.keys()].sort((a,b)=>frequency.get(b)!-frequency.get(a)!).slice(0,35);
    setResult({matched:keywords.filter(word=>words.has(word)),missing:keywords.filter(word=>!words.has(word))});
  };
  const count=(result?.matched.length??0)+(result?.missing.length??0);
  return <details className="ats-review">
    <summary>ATS keyword match</summary>
    <p>Compare resume text with a job description. The score measures coverage of up to 35 frequent role keywords.</p>
    <div className="form-grid two-columns">
      <label>Resume text<textarea rows={6} value={resumeText} maxLength={100000} onChange={event=>{setResumeText(event.target.value);setResult(undefined);}}/></label>
      <label>Job description<textarea rows={6} value={jobText} maxLength={100000} onChange={event=>{setJobText(event.target.value);setResult(undefined);}}/></label>
    </div>
    <button className="primary" disabled={!resumeText.trim()||!jobText.trim()} onClick={score}>Calculate score</button>
    {result&&<div className="ats-result" role="status">{count?<><strong>{Math.round(result.matched.length/count*100)}% match</strong><meter min={0} max={count} value={result.matched.length}/>
      <p>{result.matched.length} of {count} keywords found</p>
      <div className="form-grid two-columns">
        <div><h4>Matched</h4><p>{result.matched.join(', ')||'None'}</p></div>
        <div><h4>Missing</h4><p>{result.missing.join(', ')||'None'}</p></div>
      </div>
    </>:<p>No keywords found in the job description.</p>}</div>}
  </details>;
}
