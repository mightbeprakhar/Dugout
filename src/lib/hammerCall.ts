// What the auctioneer calls as the hammer timer runs down.

export type Call = 'none' | 'once' | 'twice';

/**
 * The call for a lot with `fraction` of its timer left. Nothing is "going" until someone has bid:
 * before the opening bid the lot just waits (and goes unsold if nobody bids).
 */
export function hammerCall(fraction: number, bids: number): Call {
  if (bids === 0) return 'none';
  return fraction < 0.22 ? 'twice' : fraction < 0.5 ? 'once' : 'none';
}
