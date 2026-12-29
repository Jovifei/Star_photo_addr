const http = require('node:http');
const levels = [1000,975,950,925,900,875,850,825,800,775,750,725,700,650,600,550,500];
const heights = {1000:100,975:300,950:500,925:750,900:1000,875:1250,850:1500,825:1750,800:2000,775:2250,750:2500,725:2750,700:3000,650:3600,600:4200,550:4900,500:5600};
const units = {time:'unixtime',temperature_2m:'°C',dew_point_2m:'°C',relative_humidity_2m:'%',
  precipitation_probability:'%',precipitation:'mm',weather_code:'wmo code',cloud_cover:'%',cloud_cover_low:'%',
  cloud_cover_mid:'%',cloud_cover_high:'%',visibility:'m',wind_speed_10m:'m/s',wind_gusts_10m:'m/s',wind_direction_10m:'°'};
for (const level of levels) {
  units[`cloud_cover_${level}hPa`]='%'; units[`relative_humidity_${level}hPa`]='%';
  units[`temperature_${level}hPa`]='°C'; units[`geopotential_height_${level}hPa`]='m';
}
http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname!=='/v1/forecast'){res.writeHead(404).end();return}
  const lat=(url.searchParams.get('latitude')??'').split(',').map(Number);
  const lon=(url.searchParams.get('longitude')??'').split(',').map(Number);
  const start=url.searchParams.get('start_date');
  const end=url.searchParams.get('end_date') ?? start;
  const begin=Date.parse(`${start}T00:00:00+08:00`);
  const finish=Date.parse(`${end}T23:00:00+08:00`);
  if(!start||!Number.isFinite(begin)||!Number.isFinite(finish)||lat.length!==lon.length||lat.length>100){res.writeHead(400).end();return}
  const times=[];
  for(let t=begin;t<=finish;t+=3600000) times.push(t/1000);
  const epoch=url.searchParams.get('timeformat')==='unixtime';
  units.time=epoch?'unixtime':'iso8601';
  const stamps=epoch?times:times.map(t=>new Date((t+28800)*1000).toISOString().slice(0,16));
  console.log('request '+lat.length+' '+start+' '+end);
  const rows=lat.map((latitude,index)=>{
    const hourly={time:stamps};
    for(const name of (url.searchParams.get('hourly')??'').split(',')) {
      const level=Number(name.match(/_(\d+)hPa$/)?.[1]);
      let value=10;
      if(name==='visibility') value=20000;
      if(name.startsWith('cloud_cover_')) value=(level===950||level===925)?82:10;
      if(name==='cloud_cover_low') value=80;
      if(name.startsWith('relative_humidity_')) value=level?(level===950||level===925?92:55):90;
      if(name.startsWith('geopotential_height_')) value=heights[level];
      if(name.startsWith('temperature_')&&level) value=12-(1000-level)*0.012;
      if(name==='precipitation') value=0;
      if(name==='wind_speed_10m') value=1.5;
      hourly[name]=times.map(()=>value);
    }
    return {location_id:index,latitude,longitude:lon[index],elevation:400,timezone:'Asia/Shanghai',utc_offset_seconds:28800,hourly_units:units,hourly};
  });
  res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(rows));
}).listen(Number(process.env.PORT||18845),'0.0.0.0',()=>console.log('synthetic weather service ready'));
