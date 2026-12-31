// Days as the game counts them. India has no daylight saving, so its offset is a constant.

export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const IST = 5.5 * HOUR;

/** The date in India, "2027-03-27". */
export const istDate = (at: number): string => new Date(at + IST).toISOString().slice(0, 10);
/** Epoch ms of a date and time in India: istTime("2027-03-27", "19:30"). */
export const istTime = (date: string, time: string): number => Date.parse(`${date}T${time}:00Z`) - IST;
/** The day an API's limit is counted over: UTC. It turns at 05:30 in India, when there is never a match on. */
export const utcDay = (at: number): string => new Date(at).toISOString().slice(0, 10);
