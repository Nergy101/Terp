import React from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';

export interface Shot {
  file: string;
  title: string;
  text: string;
}

export const SHOTS: Shot[] = [
  {file: 'App-Home.png', title: 'Home', text: 'Running agents, repos that need attention, recent activity and quick actions in one view.'},
  {file: 'App-Session-Working.png', title: 'Session view', text: 'A real terminal for the agent, with the project navigator and git context beside it.'},
  {file: 'App-Session-Waiting.png', title: 'An agent waits for you', text: 'The session that needs an answer is highlighted everywhere, in the Night theme here.'},
  {file: 'App-Notifications.png', title: 'Notifications panel', text: 'Every "needs you" alert with a summary and quick replies, answered without switching windows.'},
  {file: 'App-Notification-Popup.png', title: 'Notification popup', text: 'The popup that appears when an agent starts waiting.'},
  {file: 'App-Palette.png', title: 'Command palette', text: 'Cmd+K searches actions, projects, sessions and worktrees.'},
  {file: 'App-Settings.png', title: 'Settings', text: 'Updates, command line, themes, folders and agent modes.'},
  {file: 'App-Session-Paper.png', title: 'Light theme', text: 'The same session view in Paper.'},
];

/** A grid of app screenshots with captions; `only` picks and orders by file name. */
export default function Screenshots({only}: {only?: string[]}): React.JSX.Element {
  const shots = only ? only.map((f) => SHOTS.find((s) => s.file === f)!).filter(Boolean) : SHOTS;
  return (
    <div className="shot-grid">
      {shots.map((s) => (
        <figure key={s.file}>
          <img className="screenshot" src={useBaseUrl(`/img/screens/${s.file}`)} alt={s.title} loading="lazy" />
          <figcaption><strong>{s.title}</strong>. {s.text}</figcaption>
        </figure>
      ))}
    </div>
  );
}
