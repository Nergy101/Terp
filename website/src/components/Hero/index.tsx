import React from 'react';
import Link from '@docusaurus/Link';
import {ARCH_LABEL, OS_LABEL, megabytes, useDownload} from '../Download/useDownload';
import {heroSceneSvg} from './scene';
import styles from './styles.module.css';

export default function Hero(): React.JSX.Element {
  const {os, arch, version, files} = useDownload();
  const {kind, asset} = files[0];
  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <h1 className={styles.title}>Your calm spot above the swarm.</h1>
        <p className={styles.lead}>
          Terp is a local-first home for your AI coding agents: every repo, worktree and session in
          one calm place, and it tells you when an agent needs you.
        </p>
        <div className={styles.cta}>
          {asset ? (
            <a className={styles.primary} href={asset.browser_download_url}>
              Download for {OS_LABEL[os]} · {ARCH_LABEL[os][arch]}
              <small className={styles.primaryMeta}>{version} · {kind.label} · {megabytes(asset.size)}</small>
            </a>
          ) : (
            <Link className={styles.primary} to="/docs/install">Download Terp</Link>
          )}
          <Link className={styles.secondary} to="/docs/install">Other platforms</Link>
          <Link className={styles.secondary} href="https://github.com/Nergy101/Terp">View on GitHub</Link>
        </div>
        <span className={styles.note}>macOS, Windows and Linux · free and open source</span>
      </header>
      <div
        className={styles.scene}
        role="img"
        aria-label="Pixel landscape: a house on a mound above the water, a windmill turning, a boat sailing past; day turns to night and the window lights up"
        dangerouslySetInnerHTML={{__html: heroSceneSvg}}
      />
    </div>
  );
}
