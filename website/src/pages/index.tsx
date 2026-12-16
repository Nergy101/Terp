import Download from '@site/src/components/Download';
import React, {useState} from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import ThemedImage from '@theme/ThemedImage';
import useBaseUrl from '@docusaurus/useBaseUrl';
import Hero from '../components/Hero';
import Screenshots from '../components/Screenshots';
import ThemeCompare from '../components/ThemeCompare';
import ShotModeSwitch from '../components/ShotModeSwitch';
import type {ShotMode} from '../components/ThemedShot';

const features = [
  {scene: 'village', title: 'Home', text: 'One bento dashboard of your repos, worktrees and pull requests. Dirty, ahead and behind repos surface on their own.'},
  {scene: 'boat', title: 'Focus', text: 'Navigator, Plan / Sessions / Diff / Board tabs and a context panel, with real terminals for Claude and any agent CLI.'},
  {scene: 'night', title: 'Needs you', text: 'When an agent goes quiet and waits for input, Terp lights the window: attention dots and system notifications.'},
  {scene: 'windmill', title: 'Local-first', text: 'No account, no cloud. Config in ~/.terp, agents are the CLIs already on your PATH.'},
];

export default function Home(): React.JSX.Element {
  const [shotMode, setShotMode] = useState<ShotMode | null>(null);
  return (
    <Layout title="Your calm spot above the swarm" description="Terp is a local-first desktop app that unifies your coding swarm.">
      <Hero />
      <main className="container margin-vert--xl">
        <div style={{textAlign: 'center'}} className="margin-bottom--xl">
          <ThemedImage
            alt="Terp"
            width={1280}
            sources={{light: useBaseUrl('/img/readme/banner-light.png'), dark: useBaseUrl('/img/readme/banner-dark.png')}}
            className="pixel"
            style={{maxWidth: '100%', height: 'auto', borderRadius: 16}}
          />
        </div>
        <div className="row">
          {features.map((f) => (
            <div key={f.title} className="col col--3 margin-bottom--lg">
              <img src={useBaseUrl(`/img/scenes/terp-${f.scene}-128.png`)} width={96} height={96} alt="" className="pixel" />
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </div>
          ))}
        </div>
        <h2 className="margin-top--lg">Light or dark, your call</h2>
        <p>Drag the handle: Paper on the left, Graphite on the right. Terp ships nine themes.</p>
        <ThemeCompare name="Home" alt="Terp Home" />
        <div className="margin-top--lg" style={{display: 'flex', justifyContent: 'center'}}>
          <Download />
        </div>
        <div className="shot-heading margin-top--lg">
          <h2>See it in action</h2>
          <ShotModeSwitch value={shotMode} onChange={setShotMode} />
        </div>
        <Screenshots mode={shotMode} only={['Session-Working', 'Notifications', 'Session-Waiting', 'Palette', 'Settings', 'Notification-Popup']} />
        <p style={{textAlign: 'center'}}>
          <Link className="button button--primary button--lg" to="/docs/getting-started">Get started</Link>{' '}
          <Link className="button button--secondary button--lg" href="https://github.com/Nergy101/Terp/blob/main/CHANGELOG.md">Changelog</Link>
        </p>
      </main>
    </Layout>
  );
}
