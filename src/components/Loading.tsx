import { Backdrop } from './Backdrop';

export function Loading({ text = 'Setting up the hall…' }: { text?: string }) {
  return <div className="grid min-h-dvh place-items-center text-lg font-bold text-fg-2"><Backdrop />{text}</div>;
}
