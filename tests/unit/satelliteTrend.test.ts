import { describe,expect,it } from "vitest";
import {pilots,validTrend} from "@/lib/satelliteTrend";

function batch(){
  return {schema:1,issue:"2027-01-02T10:00:00Z",run:"2027-01-02T00:00:00Z",generated:"2027-01-02T10:00:15Z",
    source:[{start:"2027-01-02T09:00:20Z",end:"2027-01-02T09:09:40Z",published:"2027-01-02T09:18:15.000Z"},
      {start:"2027-01-02T09:30:20Z",end:"2027-01-02T09:39:40Z",published:"2027-01-02T09:48:07.000Z"}],
    sites:pilots.map(({id})=>({id,dx:2,dy:-4,observed:0,points:[0,1,2].map(i=>({motion:i<2,gfs:100,estimate:0}))}))};
}
describe("satellite feed",()=>{
  const now=Date.parse("2027-01-02T10:10:00Z");
  it("retains zeroes only during the hour and after generation",()=>{
    expect(validTrend(batch(),now)).toBe(true);
    expect(validTrend(batch(),Date.parse(batch().issue))).toBe(false);
    expect(validTrend(batch(),Date.parse(batch().issue)+3600000)).toBe(false);
  });
  it("rejects missing, late, or crossed observations and wrong model run",()=>{
    for(const change of [
      (b:ReturnType<typeof batch>)=>b.source.reverse(),
      (b:ReturnType<typeof batch>)=>b.source.pop(),
      (b:ReturnType<typeof batch>)=>b.source[1].published=b.generated,
      (b:ReturnType<typeof batch>)=>b.run=b.issue,
      (b:ReturnType<typeof batch>)=>b.sites.pop(),
      (b:ReturnType<typeof batch>)=>b.sites[0].id=b.sites[1].id,
      (b:ReturnType<typeof batch>)=>b.sites[1].dx=19,
      (b:ReturnType<typeof batch>)=>b.sites[1].points.pop(),
      (b:ReturnType<typeof batch>)=>b.sites[2].points[0].estimate=NaN,
      (b:ReturnType<typeof batch>)=>b.sites[2].points[0].gfs=101,
    ]){
      const b=batch();change(b);expect(validTrend(b,now)).toBe(false);
    }
    for(const v of [null,{}, {schema:1}, {...batch(),sites:[null]}])expect(validTrend(v,now)).toBe(false);
  });
});
