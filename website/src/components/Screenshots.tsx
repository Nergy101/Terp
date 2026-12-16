import React from 'react';
import ThemedShot, {type ShotMode} from './ThemedShot';

export interface Shot {
  file: string; // screenshot name, e.g. 'Home' for App-Home-light/dark.png
  title: string;
  text: string;
}

export const SHOTS: Shot[] = [
  {file: 'Home', title: 'Home', text: 'Running agents, repos that need attention, recent activity and quick actions in one view.'},
  {file: 'Session-Working', title: 'Session view', text: 'A real terminal for the agent, with the project navigator and git context beside it.'},
  {file: 'Session-Waiting', title: 'An agent waits for you', text: 'The session that needs an answer is highlighted everywhere, in the Night theme here.'},
  {file: 'Notifications', title: 'Notifications panel', text: 'Every "needs you" alert with a summary and quick replies, answered without switching windows.'},
  {file: 'Notification-Popup', title: 'Notification popup', text: 'The popup that appears when an agent starts waiting.'},
  {file: 'Palette', title: 'Command palette', text: 'Cmd+K searches actions, projects, sessions and worktrees.'},
  {file: 'Settings', title: 'Settings', text: 'Updates, command line, themes, folders and agent modes.'},
];

/** A grid of app screenshots with captions; `only` picks and orders by file name. */
export default function Screenshots({only, mode}: {only?: string[]; mode?: ShotMode | null}): React.JSX.Element {
  const shots = only ? only.map((f) => SHOTS.find((s) => s.file === f)!).filter(Boolean) : SHOTS;
  return (
    <div className="shot-grid">
      {shots.map((s) => (
        <figure key={s.file}>
          <ThemedShot name={s.file} alt={s.title} mode={mode} />
          <figcaption><strong>{s.title}</strong>. {s.text}</figcaption>
        </figure>
      ))}
    </div>
  );
}
