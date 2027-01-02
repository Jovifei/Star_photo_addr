"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
import {pilots,validTrend,type SatelliteTrend} from "@/lib/satelliteTrend";
import styles from "./trend.module.css";

const clock=(stamp:string,h=0)=>new Date(Date.parse(stamp)+(8+h)*3600000).toISOString().slice(5,16).replace("T"," ");
const compass=["右","右下","下","左下","左","左上","上","右上"];

export default function SatellitePage(){
  const [data,setData]=useState<SatelliteTrend|null>(null);
  const [busy,setBusy]=useState(true);
  const [site,setSite]=useState(0);
  const [round,setRound]=useState(0);
  useEffect(()=>{
    let alive=true;
    let timer:ReturnType<typeof setTimeout>;
    let controller:AbortController|undefined;
    async function read(){
      clearTimeout(timer);
      controller?.abort();
      const request=new AbortController();
      controller=request;
      let batch:SatelliteTrend|null=null;
      try {
        const res=await fetch("/api/satellite/trend",{cache:"no-store",signal:AbortSignal.any([request.signal,AbortSignal.timeout(8000)])});
        const value:unknown=res.ok?await res.json():null;
        if(validTrend(value,Date.now())) batch=value;
      } catch { /* The weather map stays available even when this supplemental feed is offline. */ }
      if(!alive||request.signal.aborted)return;
      setData(batch);
      setBusy(false);
      const expires=batch?Date.parse(batch.issue)+3600000-Date.now():60000;
      timer=setTimeout(()=>{setData(null);void read()},Math.max(50,expires));
    }
    function visible(){if(!document.hidden){setData(null);void read()}}
    const initial=new URLSearchParams(location.search).get("site");
    if(initial && round===0)queueMicrotask(()=>{if(alive)setSite(pilots.findIndex(s=>s.id===initial))});
    void read();
    document.addEventListener("visibilitychange",visible);
    return ()=>{alive=false;controller?.abort();clearTimeout(timer);document.removeEventListener("visibilitychange",visible)};
  },[round]);
  const row=data?.sites[site];
  const supported=row?.points.some(p=>p.motion);
  const sampled=data && [6,18,21].includes((new Date(data.issue).getUTCHours()+8)%24);
  return <main className={styles.page}>
    <div className={styles.wrap}>
      <header><Link href="/">← 逐星地图</Link><span>华东试验区 · {pilots.length} 处</span></header>
      <h1>卫星云层趋势</h1>
      <p>向日葵 9 号云检测与 GFS 短时推算 · 北京时间</p>
      <label>拍摄地点
        <select value={site} onChange={e=>setSite(Number(e.target.value))}>
          {site<0&&<option disabled value={-1}>当前地点未覆盖，请选择试验点</option>}
          {pilots.map(({id,name},i)=><option key={id} value={i}>{name}</option>)}
        </select>
      </label>
      {site<0?<p role="status">该地点不在试验区，未使用其他站点代替。</p>:row&&data?<section aria-live="polite">
        <div className={styles.current}>
          <div>最近观测 · {clock(data.source[1].start)}<strong>{row.observed.toFixed(0)}%</strong></div>
          <p>{supported?"云区向画面"+compass[(Math.round(Math.atan2(row.dy,row.dx)*4/Math.PI)+8)%8]+"方移动":"位移依据不足，采用静态参考"}</p>
        </div>
        <h2>未来三小时 · 云覆盖率</h2>
        <table><thead><tr><th>时刻</th><th>GFS</th><th>融合推算</th><th>位移</th></tr></thead>
          <tbody>{row.points.map((p,i)=><tr key={i}>
            <td>{clock(data.issue,i+1)}</td><td>{p.gfs.toFixed(0)}%</td>
            <td><b>{p.estimate.toFixed(0)}%</b></td><td>{p.motion?"采用":"无"}</td>
          </tr>)}</tbody>
        </table>
        <p className={styles.note}>{!sampled?"该时段未单独回测，仅供试读。":""}三小时位移增益较弱。云少时仍需看月光、能见度和地形。此处不改变观星、云海或火烧云评分。</p>
        <details><summary>查看来源、时效与回测范围</summary>
          <p>两帧卫星扫描始于 {clock(data.source[0].start)} 和 {clock(data.source[1].start)}。GFS 起报 {clock(data.run)}。推算基准 {clock(data.issue)}，生成于 {clock(data.generated)}。整点后撤下上一批。</p>
          <p>每处统计约 11 × 11 个卫星像素，移动方向取自云图，不代表地面风向。显示“无”时没有可靠运动矢量，使用观测与数值预报的静态组合。</p>
          <p>2026 年 9–10 月独立复验共 60 个日期，覆盖 06、18、21 时。未来 1 / 2 / 3 小时云量平均绝对误差约 14 / 16 / 19 个百分点。没有用实拍成功率校准。</p>
        </details>
      </section>:<div className={styles.note} role="status">{busy?"正在读取卫星趋势…":"当前没有完整、有效的新批次。请先查看地图上的原始卫星观测和逐小时天气。"} </div>}
      <footer><button type="button" disabled={busy} onClick={()=>{setBusy(true);setRound(n=>n+1)}}>重新读取</button>
      <Link href="/">返回天气预报</Link></footer>
    </div>
  </main>;
}
