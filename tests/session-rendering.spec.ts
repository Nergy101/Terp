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

test("the primary close shortcut kills the active session like Stop", async ({ page }) => {
  await page.goto("/?demo");
  await page.getByRole("button", { name: "Go into" }).first().click();
  await expect(page.locator(".xterm-rows").first()).toContainText("Fix the login redirect");

  page.on("dialog", (dialog) => void dialog.accept());
  await page.keyboard.press(process.platform === "darwin" ? "Meta+w" : "Control+w");

  await expect(page.getByText("No sessions in web yet.")).toBeVisible();
});
