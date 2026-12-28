// The player card portrait (4:5, square corners): a freely licensed photo from the time of the auction when we have
// one (src/lib/photos.ts; credits on /credits), otherwise our own illustration: a generic cricketer, generated from
// the id, in his franchise's colours and that era's cut of shirt. It never tries to look like the man.

import { memo, useState } from 'react';
import { hash } from '../lib/format';
import { eraOf, type Era } from '../lib/kit';
import { contrast, luminance } from '../lib/teamInk';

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

interface Kit { primary: string; onPrimary: string }
interface Props {
  id: string;
  name: string;
  country?: string;
  /** His photo for this auction (photoUrl), or null for the illustration. */
  photo: string | null;
  /** Colours the illustration wears: his franchise's; his country's when he has none. */
  kit?: Kit | null;
  /** The season he's drawn in, for the cut of the shirt. */
  season: number;
  /** The franchise that just bought him: a bar in its colour. */
  buyer?: Kit | null;
  /** On screen from the start (the lot card): fetched first instead of when it scrolls into view. */
  first?: boolean;
  className?: string;
}

export const Portrait = memo(function Portrait({ photo, name, buyer, first, className, ...rest }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div className={`relative aspect-[4/5] overflow-hidden bg-[#0b1240] ${className ?? ''}`}>
      {photo && photo !== failed
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={photo} alt={name} width={300} height={375} loading={first ? 'eager' : 'lazy'} fetchPriority={first ? 'high' : 'auto'} decoding="async" onError={() => setFailed(photo)} className="absolute inset-0 h-full w-full object-cover object-top" />
        : <Illustration {...rest} name={name} />}
      {buyer && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[2.7%]" style={{ background: buyer.primary }} />}
    </div>
  );
});

const mix = (hex: string, to: number, by: number) => {
  const h = hex.replace('#', ''), f = h.length === 3 ? [...h].map(c => c + c).join('') : h;
  return `#${[0, 2, 4].map(i => Math.round(parseInt(f.slice(i, i + 2), 16) * (1 - by) + to * by).toString(16).padStart(2, '0')).join('')}`;
};

const BODY = 'M4 142C5 119 17 107 43 100L60 108 77 100C103 107 115 119 116 142z';
const SLEEVES = 'M4 142C5 119 17 107 34 102.6L25 142z M116 142C115 119 103 107 86 102.6L95 142z';

/** The shirt, by era. Every cut shares one outline, so only the design changes. */
function Shirt({ era, c, dark, trim, clip }: { era: Era; c: string; dark: string; trim: string; clip: string }) {
  if (era === 'polo') return ( // 2008–12: a collar and placket, side panels, piping
    <g>
      <path d={BODY} fill={c} />
      <g clipPath={clip}>
        <path d="M0 150L20 112 30 150z M120 150L100 112 90 150z" fill={trim} />
        <path d="M43 100C29 104 18 110 10 122M77 100C91 104 102 110 110 122" fill="none" stroke={trim} strokeWidth="2.4" />
      </g>
      <path d="M57 107h6v19h-6z" fill={dark} />
      <circle cx="60" cy="114" r="1" fill={trim} /><circle cx="60" cy="121" r="1" fill={trim} />
      <path d="M46 95L60 108 50 117 38 101z M74 95L60 108 70 117 82 101z" fill={trim} />
    </g>
  );
  if (era === 'raglan') return ( // 2013–17: contrast sleeves, a V-neck, pinstripes
    <g>
      <path d={BODY} fill={c} />
      <g clipPath={clip}>
        <path d="M33 100v50M41 100v50M49 100v50M71 100v50M79 100v50M87 100v50" stroke={dark} strokeWidth="1.1" opacity="0.7" />
        <path d="M0 150V96H46L24 150z M120 150V96H74L96 150z" fill={dark} />
        <path d="M46 98L25 150M74 98L95 150" stroke={trim} strokeWidth="1.6" />
      </g>
      <path d="M46 96L60 118 74 96 78 100 60 125 42 100z" fill={trim} />
    </g>
  );
  if (era === 'panel') return ( // 2018–22: a crew neck and printed chevrons
    <g>
      <path d={BODY} fill={c} />
      <g clipPath={clip} fill="none">
        <path d="M0 112L60 144 120 112M0 122L60 154 120 122" stroke={dark} strokeWidth="5" />
        <path d="M0 103L60 135 120 103" stroke={trim} strokeWidth="2" />
        <path d={SLEEVES} fill={dark} opacity="0.55" />
      </g>
      <path d="M44 98C47 114 73 114 76 98" fill="none" stroke={trim} strokeWidth="4.5" />
    </g>
  );
  return ( // 2023 on: one colour fading into another in broken bands, a fine round neck
    <g>
      <path d={BODY} fill={c} />
      <g clipPath={clip} fill={dark}>
        <path d="M0 134h120v16H0z" />
        <path d="M0 128h38v4H0z M46 128h50v4H46z M104 128h16v4h-16z M8 122h30v3.4H8z M54 122h22v3.4H54z M88 122h30v3.4H88z M16 116.5h16v2.4H16z M94 116.5h14v2.4H94z" opacity="0.8" />
        <path d="M43 100C33 103 25 106 19 110M77 100C87 103 95 106 101 110" fill="none" stroke={trim} strokeWidth="3.2" />
      </g>
      <path d="M45 98C48 112 72 112 75 98" fill="none" stroke={trim} strokeWidth="2.6" />
    </g>
  );
}

function Illustration({ id, name, country = 'India', kit, season }: Pick<Props, 'id' | 'name' | 'country' | 'kit' | 'season'>) {
  const h = hash(id);
  const home = COUNTRY[country] ?? { kit: '#3a4a8a', trim: '#29b6ff', skin: 2 };
  const jersey = kit?.primary ?? home.kit;
  const dark = mix(jersey, 0, luminance(jersey) > 0.4 ? 0.3 : 0.42);
  const wanted = kit?.onPrimary ?? home.trim;
  const trim = contrast(wanted, jersey) >= 1.6 ? wanted : '#ffffff';
  const skin = SKIN[Math.max(0, Math.min(SKIN.length - 1, home.skin + ((h >>> 3) % 3) - 1))]!;
  const hair = HAIR[(h >>> 6) % (country === 'Australia' || country === 'England' || country === 'New Zealand' ? HAIR.length : 3)]!;
  const style = (h >>> 9) % 6; // 0 crop, 1 swept, 2 cap, 3 buzz, 4 curls, 5 long
  const beard = (h >>> 12) % 5 === 0 ? 2 : (h >>> 12) % 5 === 1 ? 1 : 0; // full, stubble, none
  const R = 20 + ((h >>> 14) % 4);
  const L = 60 - R, Rx = 60 + R;
  const crop = `M${L - 1} 58C${L - 2} 26 ${Rx + 2} 26 ${Rx + 1} 58C${Rx - 3} 46 ${60 + 8} 43 60 43S${L + 3} 46 ${L - 1} 58z`;
  const uid = `p${h.toString(36)}${season}`;

  return (
    <svg viewBox="0 0 120 150" className="absolute inset-0 h-full w-full" role="img" aria-label={`Illustration of ${name}`}>
      <defs>
        <linearGradient id={`${uid}bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={mix(jersey, 12, 0.45)} />
          <stop offset="1" stopColor="#0b1240" />
        </linearGradient>
        <clipPath id={`${uid}c`}><path d={BODY} /></clipPath>
      </defs>
      <rect width="120" height="150" fill={`url(#${uid}bg)`} />
      {/* floodlight stripes in the franchise's colour */}
      <path d="M-8 150L58 0H76L10 150z M26 150L92 0H98L32 150z" fill={jersey} opacity="0.28" />
      <path d="M84 150L128 50V150z" fill={jersey} opacity="0.16" />
      <g transform="translate(-9 -12) scale(1.15)">
        <Shirt era={eraOf(season)} c={jersey} dark={dark} trim={trim} clip={`url(#${uid}c)`} />
        <g transform="translate(6 8.6) scale(.9)">
        {/* neck */}
        <path d="M50 84h20v18l-10 9-10-9z" fill={skin} />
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
      </g>
    </svg>
  );
}
