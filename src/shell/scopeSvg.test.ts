import { describe, expect, it } from "vitest";
import { scopeCss, scopeSvgInner } from "@/shell/scopeSvg";

describe("scopeCss", () => {
  it("prefixes every selector, including lists", () => {
    expect(scopeCss(".st0 { fill: red; } .a, .b { display: none; }", "svg.x")).toBe(
      " svg.x .st0 { fill: red; } svg.x .a, svg.x .b { display: none; }".trimStart().replace(/^/, " "),
    );
  });

  it("confines a bare element rule so it cannot repaint other icons", () => {
    expect(scopeCss("path { fill: #fff; }", "svg.ai-auggie")).toContain("svg.ai-auggie path {");
  });

  it("leaves at-rules alone", () => {
    const css =
      "@font-face { font-family: 'X'; src: url(data:font/ttf;base64,AAA); } .t { font-family: 'X'; }";
    const out = scopeCss(css, "svg.x");
    expect(out).toContain("@font-face { font-family: 'X'; src: url(data:font/ttf;base64,AAA); }");
    expect(out).toContain("svg.x .t {");
  });
});

describe("scopeSvgInner", () => {
  it("scopes style blocks", () => {
    const out = scopeSvgInner('<style>path { fill: #fff; }</style><path d="M0 0"/>', "ai-a");
    expect(out).toContain("svg.ai-a path {");
  });

  it("gives ids and their references a unique prefix", () => {
    const html =
      '<defs><linearGradient id="g"/><filter id="glow"/></defs><path fill="url(#g)" filter="url(#glow)"/><use href="#g"/>';
    const out = scopeSvgInner(html, "ai-b");
    expect(out).toContain('id="ai-b-g"');
    expect(out).toContain('fill="url(#ai-b-g)"');
    expect(out).toContain('filter="url(#ai-b-glow)"');
    expect(out).toContain('href="#ai-b-g"');
    expect(out).not.toContain('id="g"');
  });

  it("leaves icons without styles or ids unchanged", () => {
    const html = '<path d="M0 0h1v1z"/>';
    expect(scopeSvgInner(html, "ai-c")).toBe(html);
  });
});
