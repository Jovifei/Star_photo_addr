import { open } from "node:fs/promises";
import path from "node:path";
import { validTrend } from "@/lib/satelliteTrend";

export const dynamic="force-dynamic";

export async function GET() {
  const directory=process.env.OBSERVING_SNAPSHOT_DIR;
  const headers={"Cache-Control":"no-store"};
  if(directory) {
    try {
      const file=await open(path.join(/* turbopackIgnore: true */ directory,"satellite-v1.json"),"r");
      try {
        const stat=await file.stat();
        if(stat.isFile() && stat.size>0 && stat.size<=32768){
          const data:unknown=JSON.parse(await file.readFile("utf8"));
          if(validTrend(data,Date.now())) {
            // Only project the public weather fields, even if a future producer adds metadata.
            const {issue,run,generated,schema}=data;
            const source=data.source.map(({start,end,published})=>({start,end,published}));
            const sites=data.sites.map(({id,dx,dy,observed,points})=>({id,dx,dy,observed,
              points:points.map(({estimate,gfs,motion})=>({estimate,gfs,motion}))}));
            return Response.json({issue,run,generated,schema,source,sites},{headers});
          }
        }
      } finally { await file.close(); }
    } catch { /* Missing, invalid or expired input must not affect normal forecast endpoints. */ }
  }
  return Response.json({status:"unavailable"},{status:503,headers});
}
