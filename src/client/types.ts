import type { TeamId } from '../engine/types';
import type { ChatMsg, ClientMsg, PublicAuction, Reaction, RoomView } from '../room/protocol';

export interface Control {
  team: TeamId;
  memberId: string;
  /** Shared screen: the key that bids for this team. */
  key?: string;
}

export interface FloatingReaction { key: number; emoji: Reaction; name: string }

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
  /** Online rooms: the chat so far (undefined on a shared screen), and reactions floating right now. */
  chat?: ChatMsg[];
  reactions?: FloatingReaction[];
  /** Why the room won't have us: the host removed us, or it's full. */
  refused?: string | null;
}
