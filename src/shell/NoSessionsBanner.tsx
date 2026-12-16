//! What the Sessions card shows when nothing is running: the pixel banner from the docs site,
//! in the variant that suits the current theme.
import bannerDark from "@/assets/terp/banner-dark.png";
import bannerLight from "@/assets/terp/banner-light.png";
import { isLightTheme } from "@/brand/themeMode";
import { useTerp } from "@/store";

export function NoSessionsBanner() {
  const light = useTerp((s) => isLightTheme(s.theme));
  return (
    <img
      src={light ? bannerLight : bannerDark}
      alt="No sessions running"
      title="No sessions running"
      width={1280}
      height={320}
      className="w-full h-auto rounded-lg"
      style={{ imageRendering: "pixelated" }}
    />
  );
}
