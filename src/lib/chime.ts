//! A short watery "blub" for "an agent needs you" (Web Audio, no asset needed):
//! a sine droplet that sweeps down in pitch with a wobble, played twice.
let context: AudioContext | null = null;

/** One droplet: pitch falls from `from` to `to` while a slow vibrato wobbles it. */
function blub(start: number, from: number, to: number, peak: number, dur: number): void {
  const osc = context!.createOscillator();
  const gain = context!.createGain();
  const vibrato = context!.createOscillator();
  const vibratoGain = context!.createGain();

  osc.type = "sine";
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(to, start + dur);

  vibrato.frequency.value = 28; // Hz — the "watery" wobble
  vibratoGain.gain.value = from * 0.06;
  vibrato.connect(vibratoGain).connect(osc.frequency);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  osc.connect(gain).connect(context!.destination);
  osc.start(start);
  osc.stop(start + dur + 0.05);
  vibrato.start(start);
  vibrato.stop(start + dur + 0.05);
}

export function playChime(): void {
  try {
    context ??= new AudioContext();
    const start = context.currentTime;
    blub(start, 720, 240, 0.16, 0.16); // big blub
    blub(start + 0.14, 520, 180, 0.10, 0.12); // smaller follow-up blub
  } catch {
    /* audio unavailable */
  }
}
