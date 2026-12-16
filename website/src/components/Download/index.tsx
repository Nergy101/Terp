import {useEffect, useMemo, useState} from 'react';
import styles from './styles.module.css';

type Os = 'macos' | 'windows' | 'linux';
type Arch = 'aarch64' | 'x86_64';
type Asset = {name: string; browser_download_url: string; size: number};

const OS_LABEL: Record<Os, string> = {macos: 'macOS', windows: 'Windows', linux: 'Linux'};
const ARCH_LABEL: Record<Os, Record<Arch, string>> = {
  macos: {aarch64: 'Apple Silicon', x86_64: 'Intel'},
  windows: {aarch64: 'ARM64', x86_64: 'x64'},
  linux: {aarch64: 'ARM64', x86_64: 'x86_64'},
};
/** The installer first, then the alternatives, per OS. */
const KINDS: Record<Os, {suffix: string; label: string}[]> = {
  macos: [{suffix: '.dmg', label: 'Disk image (.dmg)'}],
  windows: [
    {suffix: '-setup.exe', label: 'Installer (.exe)'},
    {suffix: '.msi', label: 'MSI package (.msi)'},
  ],
  linux: [
    {suffix: '.AppImage', label: 'AppImage'},
    {suffix: '.deb', label: 'Debian / Ubuntu (.deb)'},
  ],
};
const RELEASES = 'https://github.com/Nergy101/Terp/releases/latest';
const API = 'https://api.github.com/repos/Nergy101/Terp/releases/latest';

function detectOs(): Os {
  const ua = navigator.userAgent;
  if (/Windows/i.test(ua)) return 'windows';
  if (/Mac/i.test(ua) && !/iPhone|iPad/i.test(ua)) return 'macos';
  return 'linux';
}

/** Best guess for the CPU. Chromium reports it; Safari and Firefox do not, so Macs default to Apple Silicon. */
async function detectArch(os: Os): Promise<Arch> {
  const uaData = (navigator as any).userAgentData;
  try {
    const hints = await uaData?.getHighEntropyValues?.(['architecture', 'bitness']);
    if (hints?.architecture === 'arm') return 'aarch64';
    if (hints?.architecture === 'x86') return 'x86_64';
  } catch {
    /* fall through to the user agent */
  }
  if (/arm|aarch64/i.test(navigator.userAgent)) return 'aarch64';
  return os === 'macos' ? 'aarch64' : 'x86_64';
}

const mb = (bytes: number) => `${(bytes / 1048576).toFixed(0)} MB`;

export default function Download() {
  const [os, setOs] = useState<Os>('macos');
  const [arch, setArch] = useState<Arch>('aarch64');
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [version, setVersion] = useState('');
  const [detected, setDetected] = useState(false);

  useEffect(() => {
    const guess = detectOs();
    setOs(guess);
    detectArch(guess).then((a) => {
      setArch(a);
      setDetected(true);
    });
    fetch(API)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((rel) => {
        setVersion(rel.tag_name);
        setAssets(rel.assets);
      })
      .catch(() => setAssets([]));
  }, []);

  const files = useMemo(
    () =>
      KINDS[os].map((kind) => ({
        kind,
        asset: assets?.find((a) => a.name.endsWith(`-${os}-${arch}${kind.suffix}`)),
      })),
    [assets, os, arch],
  );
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
