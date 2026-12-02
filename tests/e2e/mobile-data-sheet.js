import { expect } from "@playwright/test";

export async function expandMobileDataSheet(page) {
  const sheet = page.getByTestId("mobile-data-sheet");
  for (let step = 0; step < 2; step++) {
    const level = await sheet.getAttribute("data-level");
    if (level === "full") break;
    await sheet.getByRole("button", { name: "展开数据面板" }).click();
    await expect(sheet).toHaveAttribute("data-level", level === "peek" ? /^(half|full)$/ : "full");
  }
  await expect(sheet).toHaveAttribute("data-level", "full");
  return sheet;
}
