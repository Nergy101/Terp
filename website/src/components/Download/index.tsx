import {ARCH_LABEL, OS_LABEL, RELEASES, megabytes as mb, useDownload, type Arch, type Os} from './useDownload';
import styles from './styles.module.css';

export default function Download() {
  const {os, setOs, arch, setArch, assets, version, detected, files} = useDownload();
  const [primary, ...others] = files;

  return (
    <div className={styles.card}>
      <div className={styles.row} role="group" aria-label="Operating system">
        {(Object.keys(OS_LABEL) as Os[]).map((o) => (
          <button key={o} aria-pressed={o === os} className={styles.chip} onClick={() => setOs(o)}>
            {OS_LABEL[o]}
          </button>
        ))}
      </div>
      <div className={styles.row} role="group" aria-label="Architecture">
        {(['aarch64', 'x86_64'] as Arch[]).map((a) => (
          <button key={a} aria-pressed={a === arch} className={styles.chip} onClick={() => setArch(a)}>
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
        <span className={styles.ctaTitle}>
          Download Terp {version && <small>{version}</small>} for {OS_LABEL[os]} · {ARCH_LABEL[os][arch]}
        </span>
        <span className={styles.ctaSub}>
          {primary.asset ? `${primary.kind.label} · ${mb(primary.asset.size)}` : assets ? 'Open the releases page' : 'Finding the latest release…'}
        </span>
      </a>
      <p className={styles.note}>
        {detected ? `We guessed ${OS_LABEL[os]} (${ARCH_LABEL[os][arch]}) from your browser; change it above if that is wrong.` : ''}
        {detected && os === 'macos' && ' Your browser cannot tell Apple Silicon from Intel: check Apple menu, About This Mac.'}
      </p>
      {others.some((o) => o.asset) && (
        <p className={styles.more}>
          Also available:{' '}
          {others.map(({kind, asset}) =>
            asset ? (
              <a key={kind.suffix} href={asset.browser_download_url}>
                {kind.label}
              </a>
            ) : null,
          )}
        </p>
      )}
      <p className={styles.more}>
        <a href={RELEASES} target="_blank" rel="noreferrer">
          All downloads and the standalone command-line tool
        </a>
      </p>
    </div>
  );
}
