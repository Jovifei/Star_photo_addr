import { localDateKey } from "./nighttime";

export function cloudSeaSchedule(value: unknown, days: number) {
  if (!Array.isArray(value) || value.length !== days || ![2, 3].includes(days) ||
      !value.every((ms, i) => Number.isSafeInteger(ms) && ms >= 0 && (!i || ms >= value[i - 1]))) {
    throw new Error("暂时无法确认多日额度，已保留现有结果。");
  }
  const start = Date.now();
  return value.map((ms: number) => start + ms);
}

export async function waitCloudSeaDay(schedule: number[], index: number, baseDate: string, signal: AbortSignal) {
  const due = Math.max(schedule[index], Date.now() + (index ? 60_000 : 0));
  signal.throwIfAborted();
  if (due > Date.now()) {
    await new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, Math.max(0, due - Date.now()));
      signal.addEventListener("abort", finish, { once: true });
    });
  }
  signal.throwIfAborted();
  if (Date.now() < due || baseDate !== localDateKey(new Date(), "Asia/Shanghai")) {
    throw new Error("日期或时钟已改变，已停止多日更新。");
  }
}
