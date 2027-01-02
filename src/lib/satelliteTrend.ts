import sites from "../../scripts/satellite/sites.json";
export const pilots = sites.map(({id,name}) => ({id,name}));
export type CloudEstimate = {gfs:number; estimate:number; motion:boolean};
export type Movement = {id:string; dx:number; dy:number; observed:number; points:CloudEstimate[]};
export type SatelliteTrend = {
  schema:1; issue:string; generated:string; run:string;
  source:{start:string; end:string; published:string}[];
  sites:Movement[];
};
const hour = 3600000;
function stamp(value:unknown){
  return typeof value==="string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)
    ? Date.parse(value) : NaN;
}
function percent(v:unknown){ return typeof v==="number" && v>=0 && v<=100; }
export function validTrend(input:unknown,now:number): input is SatelliteTrend {
  if (!input || typeof input!=="object") return false;
  const x=input as SatelliteTrend;
  const issue=stamp(x.issue), generated=stamp(x.generated);
  if (x.schema!==1 || issue%hour!==0 || !(issue<=generated && generated<=now && now<issue+hour) ||
      stamp(x.run)!==Math.floor((issue-6*hour)/(6*hour))*6*hour) return false;
  if(!Array.isArray(x.source) || x.source.length!==2 || !x.source.every((s,i)=>{
    const start=stamp(s?.start), end=stamp(s?.end), published=stamp(s?.published);
    const time=issue-hour+i*hour/2;
    return start>=time && start<time+60000 && end>start && end<=time+600000 &&
      end<=published && published<=issue;
  })) return false;
  return Array.isArray(x.sites) && x.sites.length===pilots.length && x.sites.every((row,i)=>
    row?.id===pilots[i].id && percent(row.observed) &&
    [row.dx,row.dy].every(n=>Number.isInteger(n)&&Math.abs(n)<=18) &&
    Array.isArray(row.points) && row.points.length===3 &&
    row.points.every(p=>percent(p?.estimate) && percent(p.gfs) && typeof p.motion==="boolean" &&
      (!p.motion || row.dx!==0 || row.dy!==0)));
}
