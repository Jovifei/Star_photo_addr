import {test,expect} from "./offline-test.js";
import {readFileSync} from "node:fs";
const pilots: {id:string}[]=JSON.parse(readFileSync("scripts/satellite/sites.json","utf8"));

test("卫星趋势能核对时刻与地点，断开后不残留分数",async({page})=>{
  let available=true;
  const issue=Date.parse("2027-01-02T10:00:00Z");
  await page.clock.install({time:new Date(issue+100000)});
  await page.route("**/api/satellite/trend",route=>available?route.fulfill({json:{
    schema:1,issue:new Date(issue).toISOString(),generated:new Date(issue+1000).toISOString(),run:"2027-01-02T00:00:00Z",
    source:[60,30].map(t=>({start:new Date(issue-60000*t).toISOString(),end:new Date(issue-60000*(t-9)).toISOString(),published:new Date(issue-60000*(t-18)).toISOString()})),
    sites:pilots.map(({id},i)=>({id,dx:2,dy:-4,observed:i,points:[1,2,3].map(h=>({gfs:30,estimate:i+h,motion:h<3}))}))
  }}):route.fulfill({status:503,json:{status:"unavailable"}}));
  await page.goto("/satellite?site=unlisted");
  await expect(page.getByText("该地点不在试验区，未使用其他站点代替。")).toBeVisible();
  await page.getByLabel("拍摄地点").selectOption("0");
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.getByLabel("拍摄地点").selectOption("2");
  await expect(page.locator("strong")).toHaveText("2%");
  await expect(page.locator("tbody b").first()).toHaveText("3%");
  await expect(page.locator("tbody tr").last()).toContainText("无");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  available=false;
  await page.clock.fastForward(3600000);
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("当前没有完整");
  await expect(page.getByRole("link",{name:"返回天气预报"})).toHaveAttribute("href","/");
});
