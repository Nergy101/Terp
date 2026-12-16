import React from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';

// Scene PNGs are 128/256/512; rendered at 128 CSS px (integer multiple of the 64 px art grid).
export default function SceneHeader({scene, children}: {scene: string; children: React.ReactNode}) {
  const src = useBaseUrl(`/img/scenes/terp-${scene}-256.png`);
  return (
    <div className="scene-header">
      <img src={src} alt={`Terp ${scene} scene`} className="pixel" width={128} height={128} />
      <p>{children}</p>
    </div>
  );
}
