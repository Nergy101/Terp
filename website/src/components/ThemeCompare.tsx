import React, {useState} from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';

/** Drag the handle to reveal the light theme on the left and the dark theme on the right. */
export default function ThemeCompare({name, alt}: {name: string; alt: string}): React.JSX.Element {
  const [split, setSplit] = useState(50);
  const light = useBaseUrl(`/img/screens/App-${name}-light.png`);
  const dark = useBaseUrl(`/img/screens/App-${name}-dark.png`);
  return (
    <div className="theme-compare">
      <img className="screenshot" src={dark} alt={`${alt} (dark theme)`} />
      <div className="theme-compare__light" style={{clipPath: `inset(0 ${100 - split}% 0 0)`}} aria-hidden="true">
        <img className="screenshot" src={light} alt="" />
      </div>
      <div className="theme-compare__handle" style={{left: `${split}%`}} aria-hidden="true">
        <span>{'↔'}</span>
      </div>
      <input
        className="theme-compare__range"
        type="range"
        min={0}
        max={100}
        value={split}
        onChange={(e) => setSplit(Number(e.target.value))}
        aria-label="Reveal the light or the dark theme"
      />
      <span className="theme-compare__label theme-compare__label--left">Paper (light)</span>
      <span className="theme-compare__label theme-compare__label--right">Graphite (dark)</span>
    </div>
  );
}
