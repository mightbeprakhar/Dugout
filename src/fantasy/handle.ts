// Display names: 3 to 20 characters, no links, nothing abusive. A filter can't catch everything, so anyone can
// report a name too (accounts.ts).

import { cleanChat } from '../room/chat';

export const NAME_MIN = 3, NAME_MAX = 20;

// Kept out of plain sight (ROT13). `inside` are never allowed; `whole` only as words of their own, because
// ordinary names contain them (Harshit, Nazim, Randip).
const inside = 'shpx,phag,avttre,avttn,snttbg,juber,ovgpu,ohyyfuvg,juvgrcbjre,uvgyre,znqnepubq,ourapubq,orurapubq,onurapubq,oruapubq,puhgvl,oubfqv,oubfnqv,unenzxube,zbgures,tnaqh,cbea'.split(',');
const whole = 'fuvg,fuvggl,encvfg,anmv,anmvf,enaqv,ybqn,ynhqn,wunag,unenzv,nff,nefr,nffubyr,qvpx,pbpx,phz,frk,encr,snt,gvg,gvgf,fyhg,cvff,xxx,xvxr,cnxv,puvax,fcvp,cuhqv,puhg,tnaq,zp,op,oxy,ergneq'.split(',');
const rot = (s: string) => s.replace(/[a-z]/g, c => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
const INSIDE = inside.map(rot), WHOLE = new Set(whole.map(rot));
const LEET: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i' };

const plain = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[013457 8@$!]/g, c => LEET[c] ?? c);
/** A letter held down, let go: "fuuuck". Doubled letters stay, or Nigam would read as something else. */
const held = (s: string) => [s, s.replace(/(.)\1{2,}/g, '$1'), s.replace(/(.)\1{2,}/g, '$1$1')];

export function abusive(name: string): boolean {
  const p = plain(name), run = p.replace(/[^a-z]/g, '');
  if (held(run).some(r => INSIDE.some(w => r.includes(w)))) return true; // spaces taken out: "f u c k"
  return p.split(/[^a-z]+/).some(w => WHOLE.has(w));
}

/** The name as it will show, or why it can't be used. */
export function checkName(raw: unknown, max = NAME_MAX): { name: string } | { error: string } {
  if (typeof raw !== 'string') return { error: 'Pick a name' };
  const name = cleanChat(raw.slice(0, 200));
  const n = [...name].length;
  if (n < NAME_MIN || n > max) return { error: `Names have ${NAME_MIN} to ${max} characters` };
  if (!/^[\p{L}\p{M}\p{N} ._'’-]+$/u.test(name) || !/\p{L}/u.test(name)) return { error: 'Use letters, numbers, spaces and . _ - only' };
  if (abusive(name)) return { error: 'Pick a different name' };
  return { name };
}
