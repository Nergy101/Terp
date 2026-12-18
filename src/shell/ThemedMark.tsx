//! The Terp mark in the current theme's palette, with the brand's clear space (1/8 of the icon) around it.
import { TerpMark, THEME_ICON, type SceneId } from "@/brand";
import { useTerp } from "@/store";

export function ThemedMark({
  scene = "calm",
  size = 32,
  title,
}: {
  scene?: SceneId;
  size?: number;
  title?: string;
}) {
  const theme = useTerp((s) => s.theme);
  const icon = THEME_ICON[theme];
  return (
    <span className="inline-flex shrink-0" style={{ padding: size / 8 }}>
      <TerpMark scene={scene} palette={icon.palette} padding={icon.padding} size={size} title={title} />
    </span>
  );
}
