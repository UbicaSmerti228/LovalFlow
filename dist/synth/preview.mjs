// Low-latency guide for the score already entered in the editor.
// Only schedule a short lookahead, even when the score has thousands of notes.
import { freq } from './score.mjs';
export function playGuide(ctx, destination, tracks, at, gain) {
  const events = [];
  for (const track of tracks)
    for (const n of track.notes) {
      if (!n.mute && !n.unvoiced && n.start + n.duration > at)
        events.push({ n, level: Math.max(0, track.volume * (n.gain ?? 1) * gain) });
    }
  events.sort((a, b) => a.n.start - b.n.start);
  const active = new Set(),
    origin = ctx.currentTime - at;
  let index = 0,
    timer;
  function schedule() {
    const now = ctx.currentTime;
    while (index < events.length && events[index].n.start + origin < now + 0.22) {
      const { n, level } = events[index++],
        start = Math.max(now, n.start + origin),
        end = n.start + n.duration + origin;
      if (!level || end <= start + 0.001) continue;
      const o = ctx.createOscillator(),
        v = ctx.createGain(),
        edge = Math.min(0.012, (end - start) * 0.3);
      o.frequency.value = freq(n.midi + Number(n.pitchOffset || 0) / 100);
      const peak = (0.16 * level) / Math.sqrt(Math.max(1, tracks.length));
      v.gain.setValueAtTime(0, start);
      v.gain.linearRampToValueAtTime(peak, start + edge);
      v.gain.linearRampToValueAtTime(peak * 0.68, end - edge);
      v.gain.linearRampToValueAtTime(0, end);
      o.connect(v);
      v.connect(destination);
      active.add(o);
      o.onended = () => {
        active.delete(o);
        o.disconnect();
        v.disconnect();
      };
      o.start(start);
      o.stop(end);
    }
    if (index < events.length) timer = setTimeout(schedule, 70);
  }
  schedule();
  return {
    stop() {
      clearTimeout(timer);
      for (const node of active) node.stop();
      active.clear();
    }
  };
}
