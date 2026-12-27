// What people type, made safe to show to a room: one line, no links, at most CHAT_MAX characters.

import { CHAT_MAX } from './protocol';

// Control characters, zero-width characters and direction overrides: they hide links and break lines.
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200d\u200e\u200f\u2028-\u202f\u2060-\u2069\ufeff]/g;
// A well-known ending, so "ok.great" and "3.5cr" stay as they are.
const ENDINGS = 'com|net|org|io|co|in|gg|me|tv|ly|to|xyz|info|biz|app|dev|link|live|shop|site|online|club|top|vip|pro|bet|games?|store|click|cc|ru|uk|us|au|pk|bd|lk|ai|be|gl|page|fun|win|casino|space|tech|news';
const LINKS = [
  /\b[a-z][a-z0-9+.-]*:\/\/\S*/giu, // any scheme
  /\bwww\.\S+/giu,
  /\b(?:mailto|tel|javascript|data):\S+/giu,
  new RegExp(`(?:[\\p{L}\\p{N}_%+-]+@)?(?:[\\p{L}\\p{N}-]+\\.)+(?:${ENDINGS})(?![\\p{L}\\p{N}-])(?::\\d+)?(?:[/?#]\\S*)?`, 'giu'), // bare domains and emails
  /(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}\/\S*/giu, // any other domain with a path
  /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:\/\S*)?/g, // IP addresses
];

export function stripLinks(text: string): string {
  let s = text;
  // again until nothing changes, so taking one link out can't leave another behind
  for (let i = 0; i < 5; i++) {
    const before = s;
    for (const re of LINKS) s = s.replace(re, ' ');
    if (s === before) return s;
  }
  return s.replace(/[/:.@]/g, ' '); // still changing: someone is nesting links on purpose
}

/** One tidy line without links. Empty when nothing is left. */
export function cleanChat(raw: string): string {
  // zero-width joiners go too: a few emoji fall apart into their parts, but a link can't hide behind one
  const line = raw.normalize('NFKC').replace(HIDDEN, c => (/\s|[\u0000-\u001f]/.test(c) ? ' ' : ''));
  const s = stripLinks(line).replace(/\s+/g, ' ').trim();
  return [...s].slice(0, CHAT_MAX).join('').trim();
}
