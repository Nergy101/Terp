//! Renders a Mage Icon (https://mageicons.com, Apache-2.0) from the generated icon data.
//! Props mirror the lucide icons they replace (`size`, `className`, `strokeWidth`), so call sites don't change.
import { createElement, type CSSProperties, type ReactNode } from "react";
import { MAGE_ICONS, type IconNode } from "@/shell/mageIcons.generated";

export interface IconProps {
  size?: number | string;
  className?: string;
  /** Overrides the icon's own stroke width (Mage icons are drawn at 1.5). */
  strokeWidth?: number | string;
  style?: CSSProperties;
}

/** `stroke-linecap` → `strokeLinecap`, the form React expects for SVG attributes. */
function reactAttr(name: string): string {
  return name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

function renderNode(node: IconNode, index: number, strokeWidth?: number | string): ReactNode {
  const props: Record<string, unknown> = { key: index };
  for (const [name, value] of Object.entries(node.attrs)) {
    props[reactAttr(name)] = name === "stroke-width" && strokeWidth !== undefined ? strokeWidth : value;
  }
  return createElement(
    node.tag,
    props,
    ...node.children.map((child, i) => renderNode(child, i, strokeWidth)),
  );
}

export function MageIcon({ name, size = 16, className, strokeWidth, style }: IconProps & { name: string }) {
  const nodes = MAGE_ICONS[name];
  if (!nodes) return null;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={`shrink-0 ${className ?? ""}`}
      style={style}
      fill="none"
      aria-hidden
    >
      {nodes.map((node, i) => renderNode(node, i, strokeWidth))}
    </svg>
  );
}

/** A component for one Mage icon: `const X = mageIcon("multiply")`. */
export function mageIcon(name: string) {
  const Icon = (props: IconProps) => <MageIcon name={name} {...props} />;
  Icon.displayName = `MageIcon(${name})`;
  return Icon;
}
