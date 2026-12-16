import {useEffect, useMemo, useState} from 'react';

export type Os = 'macos' | 'windows' | 'linux';
export type Arch = 'aarch64' | 'x86_64';
export type Asset = {name: string; browser_download_url: string; size: number};

export const OS_LABEL: Record<Os, string> = {macos: 'macOS', windows: 'Windows', linux: 'Linux'};
export const ARCH_LABEL: Record<Os, Record<Arch, string>> = {
  macos: {aarch64: 'Apple Silicon', x86_64: 'Intel'},
  windows: {aarch64: 'ARM64', x86_64: 'x64'},
  linux: {aarch64: 'ARM64', x86_64: 'x86_64'},
};
/** The installer first, then the alternatives, per OS. */
export const KINDS: Record<Os, {suffix: string; label: string}[]> = {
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
export const RELEASES = 'https://github.com/Nergy101/Terp/releases/latest';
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

export const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(0)} MB`;

/** The latest release's files for the visitor's OS and CPU (guessed from the browser, overridable). */
export function useDownload() {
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
  return {os, setOs, arch, setArch, assets, version, detected, files};
}
