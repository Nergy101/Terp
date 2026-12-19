import { expect, test } from "@playwright/test";

test("restored session output is rendered in the terminal", async ({ page }) => {
  await page.goto("/?demo");

  await page.getByRole("button", { name: "Go into" }).first().click();

  const terminalRows = page.locator(".xterm-rows").first();
  await expect(terminalRows).toContainText("Fix the login redirect");
  await expect(terminalRows).toContainText("Do you want to proceed?");
});

test("untitled session tabs show the CLI fallback", async ({ page }) => {
  await page.goto("/?demo");

  await page.getByRole("button", { name: "Show all projects" }).click();
  await page
    .getByRole("region", { name: "terp, 1 session" })
    .getByRole("button", { name: "Go into", exact: true })
    .click();

  const tab = page.locator('button[title^="zsh"]').first();
  await expect(tab).toBeVisible();
  await expect(tab).toContainText("zsh");
});
