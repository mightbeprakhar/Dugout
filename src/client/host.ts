/** The room server's host: the Worker's workers.dev host in production, wrangler dev locally. */
export const ROOM_HOST = process.env.NEXT_PUBLIC_ROOM_HOST || process.env.NEXT_PUBLIC_PARTYKIT_HOST // old name, still read
  || (typeof window !== 'undefined' ? `${window.location.hostname}:8787` : 'localhost:8787');
