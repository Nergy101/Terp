import {ARCH_LABEL, OS_LABEL, RELEASES, megabytes as mb, useDownload, type Arch, type Os} from './useDownload';
import useBaseUrl from '@docusaurus/useBaseUrl';
import styles from './styles.module.css';

/** Each OS gets its own pixel scene. */
const SCENE: Record<Os, string> = {macos: 'calm', windows: 'windmill', linux: 'boat'};

function Wordmark() {
  return (
    <span className={styles.wordmark} aria-label="Terp">
      Terp<span className={styles.cursor} aria-hidden="true" />
    </span>
  );
}

export default function Download() {
  const {os, setOs, arch, setArch, assets, version, detected, files} = useDownload();
  const [primary, ...others] = files;
  const scene = useBaseUrl(`/img/scenes/terp-${SCENE[os]}-256.png`);

  return (
    <div className={styles.card}>
      <div className={styles.top}>
        <img src={scene} alt="" width={112} height={112} className={styles.scene} />
        <div>
          <Wordmark />
          <div className={styles.tagline}>
            {version ? `${version} · ` : ''}Your calm spot above the swarm
          </div>
        </div>
      </div>
      <div className={styles.segments} role="group" aria-label="Operating system">
        {(Object.keys(OS_LABEL) as Os[]).map((o) => (
          <button key={o} aria-pressed={o === os} className={styles.seg} onClick={() => setOs(o)}>
            {OS_LABEL[o]}
          </button>
        ))}
      </div>
      <div className={styles.segments} role="group" aria-label="Architecture">
        {(['aarch64', 'x86_64'] as Arch[]).map((a) => (
          <button key={a} aria-pressed={a === arch} className={styles.seg} onClick={() => setArch(a)}>
            {ARCH_LABEL[os][a]}
            <span className={styles.sub}>{a}</span>
          </button>
        ))}
      </div>
      <a
        className={styles.cta}
        href={primary.asset?.browser_download_url ?? RELEASES}
        {...(primary.asset ? {} : {target: '_blank', rel: 'noreferrer'})}
      >
        <span className={styles.ctaTitle}>Download for {OS_LABEL[os]}</span>
        <span className={styles.ctaSub}>
          {primary.asset
            ? `${primary.kind.label} · ${mb(primary.asset.size)}`
            : assets
              ? 'Open the releases page'
              : 'Finding the latest release…'}
        </span>
      </a>
      <p className={styles.note}>
        {detected ? `Detected ${OS_LABEL[os]} (${ARCH_LABEL[os][arch]}) from your browser; change it above if that is wrong.` : ''}
        {detected && os === 'macos' && ' Browsers cannot tell Apple Silicon from Intel: check Apple menu, About This Mac.'}
      </p>
      <p className={styles.more}>
        {others.map(({kind, asset}) =>
          asset ? (
            <a key={kind.suffix} href={asset.browser_download_url}>
              {kind.label}
            </a>
          ) : null,
        )}
        <a href={RELEASES} target="_blank" rel="noreferrer">
          All downloads and the command-line tool
        </a>
      </p>
    </div>
  );
}
