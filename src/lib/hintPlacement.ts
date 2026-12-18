//! Where a tooltip goes: above its target when it fits, else below, always fully inside the window.

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Size {
  width: number;
  height: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

export function placeTooltip(
  anchor: Box,
  tooltip: Size,
  viewport: Size,
  gap = 8,
  margin = 6,
): { left: number; top: number } {
  const left = clamp(
    (anchor.left + anchor.right) / 2 - tooltip.width / 2,
    margin,
    viewport.width - tooltip.width - margin,
  );
  const above = anchor.top - gap - tooltip.height;
  const below = anchor.bottom + gap;
  const fitsAbove = above >= margin;
  const fitsBelow = below + tooltip.height <= viewport.height - margin;
  // Neither fits: take the side with more room and keep the tooltip on screen.
  const roomAbove = anchor.top;
  const roomBelow = viewport.height - anchor.bottom;
  const preferAbove = fitsAbove || (!fitsBelow && roomAbove >= roomBelow);
  const top = preferAbove ? above : below;
  return { left, top: clamp(top, margin, viewport.height - tooltip.height - margin) };
}
