// What a player costs in a match contest: 7.0 to 11.0 in halves, from his rating and how he has scored lately.
// Worked out once, when the match opens, and fixed from then on.

export const MIN_CREDITS = 7, MAX_CREDITS = 11;
/** His last matches this season that count as form, and how much of the price they can move. */
export const FORM_MATCHES = 5;
const FORM_SHARE = 0.4;

/**
 * Ratings run from about 50 to 92, and half of any two squads are above 80: the curve keeps the middle near 8.5,
 * so a hundred credits buy a few stars or an even XI, never both. Dugout points in a match average about 40, and
 * 90 a match is as good as it gets.
 */
const fromRating = (r: number) => Math.max(0, Math.min(1, (r - 50) / 43)) ** 2;
const fromForm = (points: number[]) => Math.max(0, Math.min(1, points.reduce((a, b) => a + b, 0) / points.length / 90));

/** `form`: his points in his last matches, newest last. Two or three matches say less than five. */
export function creditsFor(rating: number, form: number[]): number {
  const last = form.slice(-FORM_MATCHES), w = FORM_SHARE * (last.length / FORM_MATCHES);
  const v = last.length ? fromRating(rating) * (1 - w) + fromForm(last) * w : fromRating(rating);
  return Math.round((MIN_CREDITS + (MAX_CREDITS - MIN_CREDITS) * v) * 2) / 2;
}
