//! Inline SVGs share one document, so their `<style>` rules and `id`s are global: a catalog icon with
//! `path { fill: #fff }` or `.st0 { … }` repaints every other icon on the page, and two icons that both define
//! `id="a"` fight over `url(#a)`. This confines each icon's styles and ids to that icon.

/** Prefix every selector of a stylesheet with `scope`; at-rules (@font-face, …) are left alone. */
export function scopeCss(css: string, scope: string): string {
  return css.replace(/(^|\})\s*([^{}@][^{}]*)\{/g, (_, close: string, selectors: string) => {
    const scoped = selectors
      .split(",")
      .map((s) => `${scope} ${s.trim()}`)
      .join(", ");
    return `${close} ${scoped} {`;
  });
}

/** Confine an icon's `<style>` blocks to `svg.<className>` and give its ids a unique prefix. */
export function scopeSvgInner(html: string, className: string): string {
  const scope = `svg.${className}`;
  const withScopedStyles = html.replace(
    /(<style[^>]*>)([\s\S]*?)(<\/style>)/g,
    (_, open: string, css: string, close: string) => `${open}${scopeCss(css, scope)}${close}`,
  );
  const ids = [...withScopedStyles.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  return ids.reduce((markup, id) => {
    const unique = `${className}-${id}`;
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return markup
      .replace(new RegExp(`(\\sid=")${escaped}(")`, "g"), `$1${unique}$2`)
      .replace(new RegExp(`url\\(#${escaped}\\)`, "g"), `url(#${unique})`)
      .replace(new RegExp(`(href=")#${escaped}(")`, "g"), `$1#${unique}$2`);
  }, withScopedStyles);
}
