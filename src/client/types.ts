import type { TeamId } from '../engine/types';
import type { ClientMsg, PublicAuction, RoomView } from '../room/protocol';

export interface Control {
  team: TeamId;
  memberId: string;
  /** Shared screen: the key that bids for this team. */
  key?: string;
}

export interface RoomClient {
  view: RoomView | null;
  auction: PublicAuction | null;
  /** performance.now() when the view arrived, to run the hammer clock locally. */
  receivedAt: number;
  send: (msg: ClientMsg, asMember?: string) => void;
  error: { message: string; at: number } | null;
  status: 'connecting' | 'open' | 'closed';
  me: string;
  local: boolean;
}
