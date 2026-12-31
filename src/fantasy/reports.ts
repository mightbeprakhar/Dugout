/** Why a name was reported. Apart from accounts.ts, which browsers can't load. */
export type Why = 'rude' | 'someone' | 'other';
export const WHY: Record<Why, string> = { rude: 'Rude or hateful', someone: 'Pretends to be someone', other: 'Something else' };
