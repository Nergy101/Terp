import React from 'react';
import ThemedImage from '@theme/ThemedImage';
import useBaseUrl from '@docusaurus/useBaseUrl';

export type ShotMode = 'light' | 'dark';

/**
 * A screenshot: `App-<name>-light.png` or `App-<name>-dark.png`.
 * Follows the site's colour mode unless `mode` pins it.
 */
export default function ThemedShot({name, alt, mode}: {name: string; alt: string; mode?: ShotMode | null}): React.JSX.Element {
  const light = useBaseUrl(`/img/screens/App-${name}-light.png`);
  const dark = useBaseUrl(`/img/screens/App-${name}-dark.png`);
  if (mode) return <img className="screenshot" src={mode === 'light' ? light : dark} alt={alt} loading="lazy" />;
  return <ThemedImage className="screenshot" alt={alt} sources={{light, dark}} loading="lazy" />;
}
