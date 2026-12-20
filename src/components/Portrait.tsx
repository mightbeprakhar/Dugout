// The player card portrait: a freely licensed photo from Wikimedia Commons when we have one
// (scripts/data/photos.ts; credits on /credits), otherwise our own illustration generated from the id.
// Never agency or IPL photos: only Commons files under CC0, CC BY, CC BY-SA or public domain.

import { memo, useState } from 'react';
import photoIds from '../../data/photos/ids.json';
import { hash } from '../lib/format';

const PHOTOS = new Set<string>(photoIds as string[]);
export const hasPhoto = (id: string) => PHOTOS.has(id);

const COUNTRY: Record<string, { kit: string; trim: string; skin: number }> = {
  India: { kit: '#1f5fd6', trim: '#ff9933', skin: 3 },
  Australia: { kit: '#f4c430', trim: '#0d5e3a', skin: 1 },
  England: { kit: '#1d2d5c', trim: '#d21034', skin: 1 },
  'South Africa': { kit: '#0f7a4a', trim: '#ffcc33', skin: 2 },
  'New Zealand': { kit: '#1b1b22', trim: '#9fe3c4', skin: 1 },
  'West Indies': { kit: '#7a1630', trim: '#f6c445', skin: 4 },
  'Sri Lanka': { kit: '#1b3f91', trim: '#f6b40e', skin: 3 },
  Afghanistan: { kit: '#2156c6', trim: '#d32011', skin: 2 },
  USA: { kit: '#16285a', trim: '#b22234', skin: 2 },
  Zimbabwe: { kit: '#d4202c', trim: '#f7d417', skin: 4 },
  Bangladesh: { kit: '#006a4e', trim: '#f42a41', skin: 3 },
};
const SKIN = ['#f3cfb0', '#e6b48d', '#cf9670', '#b47a53', '#93603d', '#70452a'];
const HAIR = ['#17110d', '#2b1d14', '#3d2a1c', '#5a3b22', '#8b6a3e'];

interface Props {
  id: string;
  country?: string;
  /** Team kit colours when he belongs to a franchise. */
  kit?: { primary: string; onPrimary: string } | null;
  className?: string;
}

export const Portrait = memo(function Portrait(props: Props) {
  const [failed, setFailed] = useState(false);
  if (PHOTOS.has(props.id) && !failed) return <Photo {...props} onError={() => setFailed(true)} />;
  return <Illustration {...props} />;
});

const ARCH = 'M0 140V48a60 48 0 0 1 120 0v92z';

/** A real photo in the same arched frame, graded into the hall and tinted with the buyer's colours once sold. */
function Photo({ id, kit, className, onError }: Props & { onError: () => void }) {
  const uid = `ph${hash(id).toString(36)}`;
  return (
    <svg viewBox="0 0 120 140" className={className} role="img" aria-label="Player photo (Wikimedia Commons)">
      <defs>
        <clipPath id={`${uid}clip`}><path d={ARCH} /></clipPath>
        <linearGradient id={`${uid}fade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.55" stopColor="#0b081c" stopOpacity="0" />
          <stop offset="1" stopColor={kit?.primary ?? '#0b081c'} stopOpacity={kit ? 0.75 : 0.7} />
        </linearGradient>
      </defs>
      <g clipPath={`url(#${uid}clip)`}>
        <rect width="120" height="140" fill="#1a1533" />
        <image href={`/players/${id}.webp`} width="120" height="140" preserveAspectRatio="xMidYMin slice" onError={onError} />
        <rect width="120" height="140" fill={`url(#${uid}fade)`} />
      </g>
      <path d="M1 140V48a59 47 0 0 1 118 0v92" fill="none" stroke={kit?.primary ?? '#fff3d4'} strokeOpacity={kit ? 0.9 : 0.25} strokeWidth={kit ? 2.5 : 1.5} />
    </svg>
  );
}

function Illustration({ id, country = 'India', kit, className }: Props) {
  const h = hash(id);
  const c = COUNTRY[country] ?? { kit: '#4b4370', trim: '#f2b544', skin: 2 };
  const jersey = kit?.primary ?? c.kit;
  const trim = kit?.onPrimary ?? c.trim;
  const skin = SKIN[Math.max(0, Math.min(SKIN.length - 1, c.skin + ((h >>> 3) % 3) - 1))]!;
  const hair = HAIR[(h >>> 6) % (country === 'Australia' || country === 'England' || country === 'New Zealand' ? HAIR.length : 3)]!;
  const style = (h >>> 9) % 6; // 0 crop, 1 swept, 2 cap, 3 buzz, 4 curls, 5 long
  const beard = (h >>> 12) % 5 === 0 ? 2 : (h >>> 12) % 5 === 1 ? 1 : 0; // full, stubble, none
  const R = 20 + ((h >>> 14) % 4);
  const L = 60 - R, Rx = 60 + R;
  const crop = `M${L - 1} 58C${L - 2} 26 ${Rx + 2} 26 ${Rx + 1} 58C${Rx - 3} 46 ${60 + 8} 43 60 43S${L + 3} 46 ${L - 1} 58z`;
  const num = 1 + ((h >>> 16) % 98);
  const uid = `p${h.toString(36)}`;

  return (
    <svg viewBox="0 0 120 140" className={className} role="img" aria-label="Illustrated player card">
      <defs>
        <linearGradient id={`${uid}bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={jersey} stopOpacity="0.55" />
          <stop offset="1" stopColor="#0b081c" stopOpacity="0.95" />
        </linearGradient>
        <radialGradient id={`${uid}spot`} cx="0.5" cy="0.25" r="0.7">
          <stop offset="0" stopColor="#fff3d4" stopOpacity="0.45" />
          <stop offset="1" stopColor="#fff3d4" stopOpacity="0" />
        </radialGradient>
        <clipPath id={`${uid}clip`}><path d={ARCH} /></clipPath>
      </defs>
      <g clipPath={`url(#${uid}clip)`}>
        <rect width="120" height="140" fill={`url(#${uid}bg)`} />
        <rect width="120" height="140" fill={`url(#${uid}spot)`} />
        {/* shoulders and jersey */}
        <path d="M6 140c2-24 16-34 36-38l18 10 18-10c20 4 34 14 36 38z" fill={jersey} />
        <path d="M42 102l18 18 18-18-6-3-12 10-12-10z" fill={trim} opacity="0.9" />
        <path d="M6 140c1-10 4-17 9-22l4 22z M114 140c-1-10-4-17-9-22l-4 22z" fill="#000" opacity="0.18" />
        <text x="84" y="134" textAnchor="middle" fontFamily="var(--font-display)" fontWeight="800" fontSize="20" fill={trim} opacity="0.85">{num}</text>
        {/* neck */}
        <path d="M51 84h18v18l-9 8-9-8z" fill={skin} />
        <path d="M51 90h18v5c-6 3-12 3-18 0z" fill="#000" opacity="0.15" />
        {/* ears + head */}
        <ellipse cx={L + 1} cy="63" rx="4" ry="6" fill={skin} />
        <ellipse cx={Rx - 1} cy="63" rx="4" ry="6" fill={skin} />
        <ellipse cx="60" cy="60" rx={R} ry="27" fill={skin} />
        <path d={`M${L + 4} 72c6 16 ${2 * R - 8 - 6} 16 ${2 * R - 8} 0`} fill="none" stroke="#000" strokeOpacity="0.07" strokeWidth="5" />
        {beard === 2 && <path d={`M${L + 1} 58C${L + 1} 84 ${60 - 10} 89 60 89S${Rx - 1} 84 ${Rx - 1} 58C${Rx - 5} 70 ${60 + 9} 75 60 75S${L + 5} 70 ${L + 1} 58z`} fill={hair} opacity="0.9" />}
        {beard === 1 && <path d={`M${L + 1} 58C${L + 1} 84 ${60 - 10} 89 60 89S${Rx - 1} 84 ${Rx - 1} 58C${Rx - 5} 70 ${60 + 9} 75 60 75S${L + 5} 70 ${L + 1} 58z`} fill={hair} opacity="0.28" />}
        {/* face */}
        <path d={`M${60 - 12} 53.5q4-2.4 8 0M${60 + 4} 53.5q4-2.4 8 0`} stroke={hair} strokeWidth="2.2" strokeLinecap="round" fill="none" />
        <ellipse cx="52" cy="60" rx="1.9" ry="2.3" fill="#1b1220" />
        <ellipse cx="68" cy="60" rx="1.9" ry="2.3" fill="#1b1220" />
        <path d="M60 62v6.5h-2.2" stroke="#000" strokeOpacity="0.18" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        {beard !== 2 && <path d="M55 76.5q5 2.6 10 0" stroke="#5a2c22" strokeOpacity="0.55" strokeWidth="1.8" fill="none" strokeLinecap="round" />}
        {beard === 2 && <path d="M54 74.5q6-3 12 0" stroke={hair} strokeWidth="3" fill="none" strokeLinecap="round" />}
        {/* hair or cap */}
        {style !== 2 && style !== 5 && <path d={crop} fill={hair} opacity={style === 3 ? 0.6 : 1} />}
        {style === 1 && <path d={`M${L + 2} 50C${L + 6} 34 ${60 + 6} 30 ${Rx + 2} 44C${60 + 6} 40 ${60 - 6} 44 ${L + 2} 50z`} fill={hair} />}
        {style === 4 && (
          <g fill={hair}>
            {Array.from({ length: 7 }, (_, i) => (
              <circle key={i} cx={L + 3 + (i * (2 * R - 6)) / 6} cy={41 - Math.sin((i / 6) * Math.PI) * 8} r="6.5" />
            ))}
          </g>
        )}
        {style === 5 && <path d={`M${L - 2} 66C${L - 6} 22 ${Rx + 6} 22 ${Rx + 2} 66L${Rx - 2} 60C${Rx - 2} 46 ${60 + 6} 44 60 44S${L + 2} 46 ${L + 2} 60z`} fill={hair} />}
        {style === 2 && (
          <g>
            <path d={`M${L - 2} 52C${L - 2} 23 ${Rx + 2} 23 ${Rx + 2} 52z`} fill={jersey} />
            <path d={`M${L - 2} 52H${Rx + 2}c7 0 14 1.5 16 4.5H${L - 2}z`} fill={jersey} />
            <path d={`M${L - 2} 52H${Rx + 16}`} stroke="#000" strokeOpacity="0.3" strokeWidth="1.2" />
            <path d="M56 37h8" stroke={trim} strokeWidth="3" strokeLinecap="round" />
          </g>
        )}
      </g>
      <path d="M1 140V48a59 47 0 0 1 118 0v92" fill="none" stroke="#fff3d4" strokeOpacity="0.25" strokeWidth="1.5" />
    </svg>
  );
}

