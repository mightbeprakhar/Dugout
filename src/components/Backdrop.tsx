// The night behind everything: a deep navy gradient, two faint floodlight glows at the top and
// faint scan lines on the lower third. Pure CSS on one fixed layer, so it costs nothing on phones.

const NIGHT = [
  'radial-gradient(60% 45% at 22% 0%, rgba(110,140,255,.14), transparent 70%)',
  'radial-gradient(55% 40% at 80% 4%, rgba(110,140,255,.10), transparent 70%)',
  'linear-gradient(180deg, #070b26 0%, #050819 45%, #020309 100%)',
].join(',');

export function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10" style={{ background: NIGHT }}>
      <div className="absolute inset-x-0 bottom-0 h-1/3" style={{ background: 'repeating-linear-gradient(180deg, rgba(255,255,255,.025) 0 2px, transparent 2px 14px)' }} />
    </div>
  );
}
