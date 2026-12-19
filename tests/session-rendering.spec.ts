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

test("only the active terminal is mounted when a project has multiple tabs", async ({ page }) => {
  await page.goto("/?demo");
  await page
    .getByRole("region", { name: "api, 2 sessions" })
    .getByRole("button", { name: "Go into", exact: true })
    .first()
    .click();

  await expect(page.locator(".xterm")).toHaveCount(1);
});

test("alternate-screen output is replayed when a session is reattached", async ({ page }) => {
  await page.goto("/?demo");
  const openVibe = () =>
    page
      .getByRole("region", { name: "billing, 1 session" })
      .getByRole("button", { name: "Go into", exact: true });
  await openVibe().click();

  const terminalRows = page.locator(".xterm-rows").first();
  await expect(terminalRows).toContainText("Mistral Vibe");
  await expect(terminalRows).toContainText("Type /help for more information");

  await page.locator('button[title^="Terp — Home"]').click();
  await openVibe().click();
  await expect(terminalRows).toContainText("Mistral Vibe");
  await expect(terminalRows).toContainText("Type /help for more information");
});

test("defers full-screen output until a hidden terminal becomes visible", async ({ page }) => {
  await page.goto("/?demo");
  const openVibe = () =>
    page
      .getByRole("region", { name: "billing, 1 session" })
      .getByRole("button", { name: "Go into", exact: true });
  const button = (await openVibe().elementHandle())!;

  await page.evaluate(() => {
    document.getElementById("root")!.style.display = "none";
  });
  await button.evaluate((el) => (el as HTMLElement).click());
  await page.locator(".xterm").waitFor({ state: "attached" });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    document.getElementById("root")!.style.display = "";
  });

  const terminalRows = page.locator(".xterm-rows").first();
  await expect(terminalRows).toContainText("Mistral Vibe");
  await expect(terminalRows).toContainText("Initializing…");
});

test("renders live output when a fresh session starts with an empty snapshot", async ({ page }) => {
  await page.goto("/?demo");
  await page.waitForFunction(() =>
    Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__),
  );
  await page.evaluate(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
      };
      __demoEmit: (event: string, payload: unknown) => void;
    };
    const originalInvoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd, args = {}) => {
      if (args.id === 6 && (cmd === "session_subscribe" || cmd === "session_output")) {
        if (cmd === "session_output") {
          setTimeout(() => {
            w.__demoEmit("session://output/6", {
              seq: 1,
              b64: btoa("\u001b[?1049h\u001b[2;3HFresh Vibe live\u001b[?2026l"),
            });
          }, 100);
        }
        return { last_seq: 0, chunks: [] };
      }
      if (args.id === 6 && cmd === "session_screen") {
        return { last_seq: 0, alternate: false, contents: "" };
      }
      return originalInvoke(cmd, args);
    };
  });

  await page
    .getByRole("region", { name: "billing, 1 session" })
    .getByRole("button", { name: "Go into", exact: true })
    .click();

  await expect(page.locator(".xterm-rows").first()).toContainText("Fresh Vibe live");
});

test("reattaches a full-screen terminal when a spawn happens while Sessions is unmounted", async ({
  page,
}) => {
  await page.goto("/?demo");
  await page.waitForFunction(() =>
    Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__),
  );
  await page.evaluate(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
      };
      __xtermMounts: number;
    };
    const originalInvoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd, args = {}) => {
      if (cmd === "spawn_agent") return 6;
      return originalInvoke(cmd, args);
    };
    w.__xtermMounts = 0;
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (
            node instanceof HTMLElement &&
            (node.matches(".xterm") || Boolean(node.querySelector(".xterm")))
          ) {
            w.__xtermMounts += 1;
          }
        }
      }
    });
    observer.observe(document.getElementById("root")!, { childList: true, subtree: true });
  });

  await page.evaluate(async () => {
    const { api } = await import("/src/lib/tauri.ts");
    await api.spawnAgent("vibe", "/Users/user/repos/billing", []);
  });

  await page
    .getByRole("region", { name: "billing, 1 session" })
    .getByRole("button", { name: "Go into", exact: true })
    .click();

  const terminalRows = page.locator(".xterm-rows").first();
  await expect(terminalRows).toContainText("Mistral Vibe");
  await page.waitForFunction(() => (window as unknown as { __xtermMounts: number }).__xtermMounts >= 2);
  await expect(terminalRows).toContainText("Mistral Vibe");
  await expect(terminalRows).toContainText("Type /help for more information");
});
