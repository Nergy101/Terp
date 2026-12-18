import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/tauri";
import { killSessionWithConfirmation } from "@/lib/sessionActions";
import { useTerp } from "@/store";

vi.mock("@/lib/tauri", () => ({
  api: { killSession: vi.fn() },
}));

const session = { id: 7, cli: "claude", cwd: "/code/a" };

beforeEach(() => {
  vi.mocked(api.killSession).mockReset();
  useTerp.setState({ toasts: [] });
});

describe("killSessionWithConfirmation", () => {
  it("does nothing when confirmation is declined", async () => {
    const confirmed = await killSessionWithConfirmation(session, { confirm: () => false });
    expect(confirmed).toBe(false);
    expect(api.killSession).not.toHaveBeenCalled();
  });

  it("kills and runs cleanup only after confirmation", async () => {
    vi.mocked(api.killSession).mockResolvedValue(undefined);
    const onKilled = vi.fn();
    const confirmed = await killSessionWithConfirmation(session, { confirm: () => true, onKilled });
    expect(confirmed).toBe(true);
    expect(api.killSession).toHaveBeenCalledWith(7);
    expect(onKilled).toHaveBeenCalledOnce();
  });

  it("offers a retry when the backend kill fails", async () => {
    vi.mocked(api.killSession).mockRejectedValueOnce("no").mockResolvedValueOnce(undefined);
    const onKilled = vi.fn();
    const confirmed = await killSessionWithConfirmation(session, { confirm: () => true, onKilled });
    expect(confirmed).toBe(false);
    expect(onKilled).not.toHaveBeenCalled();
    const retry = useTerp.getState().toasts.at(-1)?.actions?.[0];
    expect(retry?.label).toBe("Retry");
    retry?.onClick();
    await Promise.resolve();
    await Promise.resolve();
    expect(api.killSession).toHaveBeenCalledTimes(2);
    expect(onKilled).toHaveBeenCalledOnce();
  });

  it("awaits async window.confirm before killing", async () => {
    let resolveConfirm!: (value: boolean) => void;
    const originalConfirm = window.confirm;
    window.confirm = (() =>
      new Promise<boolean>((resolve) => {
        resolveConfirm = resolve;
      })) as unknown as typeof window.confirm;
    try {
      const pending = killSessionWithConfirmation(session);
      await Promise.resolve();
      expect(api.killSession).not.toHaveBeenCalled();

      resolveConfirm(false);
      await expect(pending).resolves.toBe(false);
      expect(api.killSession).not.toHaveBeenCalled();
    } finally {
      window.confirm = originalConfirm;
    }
  });

  it("kills only after an async confirmation resolves true", async () => {
    vi.mocked(api.killSession).mockResolvedValue(undefined);
    let resolveConfirm!: (value: boolean) => void;
    const onKilled = vi.fn();
    const pending = killSessionWithConfirmation(session, {
      confirm: () =>
        new Promise<boolean>((resolve) => {
          resolveConfirm = resolve;
        }),
      onKilled,
    });
    await Promise.resolve();
    expect(api.killSession).not.toHaveBeenCalled();

    resolveConfirm(true);
    await expect(pending).resolves.toBe(true);
    expect(api.killSession).toHaveBeenCalledWith(7);
    expect(onKilled).toHaveBeenCalledOnce();
  });
});
