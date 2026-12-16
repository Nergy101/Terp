import React from 'react';
import {useColorMode} from '@docusaurus/theme-common';
import type {ShotMode} from './ThemedShot';

/** Light/dark switch for the screenshots only. It starts at the site's colour mode and then stays where the visitor put it. */
export default function ShotModeSwitch({value, onChange}: {value: ShotMode | null; onChange: (mode: ShotMode) => void}): React.JSX.Element {
  const {colorMode} = useColorMode();
  const current: ShotMode = value ?? colorMode;
  return (
    <div className="shot-switch" role="group" aria-label="Screenshot theme">
      {(['light', 'dark'] as const).map((mode) => (
        <button key={mode} type="button" aria-pressed={current === mode} className={current === mode ? 'is-active' : ''} onClick={() => onChange(mode)}>
          {mode === 'light' ? 'Light' : 'Dark'}
        </button>
      ))}
    </div>
  );
}
