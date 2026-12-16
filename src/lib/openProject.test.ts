import { beforeEach, describe, expect, it } from "vitest";
import { openProject } from "@/lib/openProject";
import { useTerp } from "@/store";

const project = { name: "api", path: "/code/api", root: "/code" } as Parameters<typeof openProject>[0];

describe("openProject", () => {
  beforeEach(() => useTerp.setState({ selectedProject: null, focusTab: "plan", mode: "home" }));

  it("opens the project on its Settings tab", () => {
    openProject(project, "settings");
    const st = useTerp.getState();
    expect(st.selectedProject?.path).toBe("/code/api");
    expect(st.focusTab).toBe("settings");
    expect(st.mode).toBe("focus");
  });

  it("opens the project on its Sessions tab when its name was clicked", () => {
    openProject(project, "sessions");
    expect(useTerp.getState().focusTab).toBe("sessions");
  });
});
