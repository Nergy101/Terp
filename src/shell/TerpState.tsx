//! Illustrated app states (clean · storm · update · finished · empty · quiet), animated unless motion is off.
import {
  AnimatedMark,
  STATE_BG,
  STATE_EXTRAS,
  STATE_GRIDS,
  STATE_META,
  STATE_PALETTE,
  type StateId,
} from "@/brand";
import { useAnimate } from "@/shell/useAnimate";

export function TerpState({ state, size = 96 }: { state: StateId; size?: number }) {
  const animate = useAnimate();
  return (
    <AnimatedMark
      grid={STATE_GRIDS[state]}
      palette={STATE_PALETTE[state]}
      bg={STATE_BG[state]}
      extras={STATE_EXTRAS[state]}
      size={size}
      animate={animate}
      title={STATE_META[state].title}
    />
  );
}
