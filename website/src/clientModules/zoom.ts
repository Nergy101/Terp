//! Click a screenshot to view it larger; click again, or press Escape, to close.
//! Loaded on every page through `clientModules` in docusaurus.config.ts.

const OVERLAY_CLASS = 'zoom-overlay';

function close(): void {
  document.querySelector(`.${OVERLAY_CLASS}`)?.remove();
  document.removeEventListener('keydown', closeOnEscape);
}

function closeOnEscape(event: KeyboardEvent): void {
  if (event.key === 'Escape') close();
}

function open(image: HTMLImageElement): void {
  const overlay = document.createElement('div');
  overlay.className = OVERLAY_CLASS;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', image.alt || 'Screenshot');
  const large = document.createElement('img');
  large.src = image.currentSrc || image.src;
  large.alt = image.alt;
  overlay.append(large);
  overlay.addEventListener('click', close);
  document.body.append(overlay);
  document.addEventListener('keydown', closeOnEscape);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    if (!target.classList.contains('screenshot') || target.closest('.theme-compare')) return;
    open(target);
  });
}
