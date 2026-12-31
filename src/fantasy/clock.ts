// The time the game runs on. The real season is on the real clock; the practice season's runs faster, and
// stands still while nobody is there.

export interface ClockState { /** Game time and real time when it was last set. */ at: number; real: number; speed: number; paused: boolean }

export const REAL: ClockState = { at: 0, real: 0, speed: 1, paused: false };
export const gameNow = (c: ClockState, real: number): number => c.at + (c.paused ? 0 : (real - c.real) * c.speed);
/** The real time at which the game's clock says `at`. */
export const realAt = (c: ClockState, at: number): number => c.real + (at - c.at) / c.speed;
export const setPaused = (c: ClockState, paused: boolean, real: number): ClockState => ({ at: gameNow(c, real), real, speed: c.speed, paused });

/** The practice season: an hour of it is a minute, a match is over in four, and the season in a day and a bit. */
export const SPEED = 60;
