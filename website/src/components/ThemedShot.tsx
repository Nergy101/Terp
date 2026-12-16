import React from 'react';
import ThemedImage from '@theme/ThemedImage';
import useBaseUrl from '@docusaurus/useBaseUrl';

/** A screenshot that follows the site's colour mode: `App-<name>-light.png` or `App-<name>-dark.png`. */
export default function ThemedShot({name, alt}: {name: string; alt: string}): React.JSX.Element {
  const light = useBaseUrl(`/img/screens/App-${name}-light.png`);
  const dark = useBaseUrl(`/img/screens/App-${name}-dark.png`);
  return <ThemedImage className="screenshot" alt={alt} sources={{light, dark}} loading="lazy" />;
}
