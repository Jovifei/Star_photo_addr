import type { Metadata } from "next";
import { getShanghaiDate } from "@/data/observingSites/catalog";
import FireglowClient from "./FireglowClient";
import "./fireglow.css";

export const metadata: Metadata = {
  title: "火烧云条件地图｜逐霞 · 晨昏窗口条件指数",
  alternates: { canonical: "/fireglow" },
  description:
    "今天/明天/后天与未来三日的晚霞朝霞条件指数分布、鲜艳度、金色/蓝色时刻与天文晨昏；指数尚未完成长期实拍概率校准。",
};

export default async function FireglowPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      params.append(key, item);
    }
  }
  return <FireglowClient initialSearch={params.toString()} initialDate={getShanghaiDate()} />;
}
