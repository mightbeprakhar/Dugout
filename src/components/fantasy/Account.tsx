'use client';
// Playing without signing in: a name, a backup code shown once, and bringing a team back with it.

import { useCallback, useEffect, useState } from 'react';
import { failed } from '../../client/fantasyApi';
import { useFantasy } from '../../client/useFantasy';
import type { Me } from '../../fantasy/accounts';
import { savedName } from '../../lib/identity';
import { Button, FramePanel, SectionTitle, cx } from '../ui';
import { Note, Sheet } from './bits';
import { CLIENT, GoogleButton } from './Google';

const FIELD = 'min-h-12 w-full border-[1.5px] border-frame bg-slot px-4 text-lg font-bold text-white placeholder:font-semibold';

/** The code, once, with ways to keep it. */
export function BackupCode({ code, name }: { code: string; name: string }) {
  const [said, setSaid] = useState('');
  const text = `Dugout Fantasy backup code for ${name}\n\n${code}\n\nUse it at /fantasy, "I have a backup code", to get your teams back on any device.\nAnyone with this code can play as you, so keep it to yourself.\n`;
  const copy = async () => { try { await navigator.clipboard.writeText(code); setSaid('Copied'); } catch { setSaid('Couldn’t copy. Write it down instead'); } };
  const download = () => {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.href = url; a.download = 'dugout-fantasy-backup-code.txt'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setSaid('Downloaded');
  };
  return (
    <div className="grid gap-3">
      <p className="copy text-fg-2">Your teams are saved for this device. This code brings them back on another one, or if you clear your browser. It is shown once.</p>
      <p data-testid="backup-code" className="tabular select-all border-[1.5px] border-amber bg-slot px-2 py-4 text-center text-[22px] font-bold tracking-[0.06em] sm:text-[26px]">{code}</p>
      <div className="grid grid-cols-2 gap-3"><Button onClick={() => void copy()}>Copy</Button><Button onClick={download}>Download</Button></div>
      <p role="status" className="min-h-5 text-center text-sm font-semibold text-good">{said}</p>
    </div>
  );
}

export function AccountSheet() {
  const { asking, ask, api, signIn, me } = useFantasy();
  const [view, setView] = useState<'new' | 'code' | 'back' | 'google'>('new'), [credential, setCredential] = useState('');
  const [name, setName] = useState(''), [code, setCode] = useState(''), [made, setMade] = useState<{ code: string; name: string } | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { if (asking) { setView('new'); setError(''); setMade(null); setCode(''); setName(n => n || savedName()); } }, [asking]);

  const done = () => { const then = asking?.then; ask(null); then?.(); };
  const create = async () => {
    setBusy(true); setError('');
    const r = await api<{ me: Me; token: string; code: string }>({ op: 'create', name });
    setBusy(false);
    if (failed(r)) return setError(r.error);
    signIn({ me: r.me, token: r.token });
    setMade({ code: r.code, name: r.me.name });
    setView('code');
  };
  const restore = async () => {
    setBusy(true); setError('');
    const r = await api<{ me: Me; token: string }>({ op: 'restore', code });
    setBusy(false);
    if (failed(r)) return setError(r.error);
    signIn({ me: r.me, token: r.token });
    ask(null); // not the save that was waiting: it would write over the team he has just brought back
  };
  /** In with Google: straight to the account, or a name first for someone new. */
  const google = async (c: string, as?: string) => {
    setBusy(true); setError('');
    const r = await api<{ me: Me; token: string } | { needName: true }>({ op: 'google', credential: c, ...(as === undefined ? {} : { name: as }) });
    setBusy(false);
    if (failed(r)) return setError(r.error);
    if ('needName' in r) { setCredential(c); setView('google'); return; }
    signIn(r);
    // someone new carries on with the save that was waiting; someone coming back keeps the team he has
    if (as !== undefined) done(); else ask(null);
  };
  const title = view === 'code' ? 'Keep this code' : view === 'back' ? 'Bring your team back' : 'Your name';
  return (
    <Sheet open={!!asking && (!me || view === 'code')} onClose={() => (view === 'code' ? done() : ask(null))} title={title}
      foot={view === 'code' ? <Button variant="primary" className="w-full" onClick={done}>I’ve kept it</Button> : undefined}>
      {view === 'code' && made && <BackupCode {...made} />}
      {view === 'new' && (
        <form className="grid gap-3" onSubmit={e => { e.preventDefault(); void create(); }}>
          <p className="copy text-fg-2">{asking?.why}</p>
          <input value={name} onChange={e => setName(e.target.value)} maxLength={20} minLength={3} aria-label="Display name" placeholder="3 to 20 characters" autoComplete="nickname" className={FIELD} />
          {error && <Note tone="bad">{error}</Note>}
          <Button variant="primary" type="submit" disabled={busy || name.trim().length < 3} className="min-h-12">Play</Button>
          {CLIENT && <div className="grid gap-2 border-t border-rule pt-4"><GoogleButton onToken={c => void google(c)} /><p className="copy text-center text-sm text-muted">Optional. Your teams follow you to any device.</p></div>}
          <button type="button" onClick={() => { setView('back'); setError(''); }} className="min-h-11 font-semibold text-cyan">I have a backup code</button>
        </form>
      )}
      {view === 'google' && (
        <form className="grid gap-3" onSubmit={e => { e.preventDefault(); void google(credential, name); }}>
          <p className="copy text-fg-2">You’re new here. Pick the name others see in the tables. We don’t keep your Google name, email or photo.</p>
          <input value={name} onChange={e => setName(e.target.value)} maxLength={20} minLength={3} aria-label="Display name" placeholder="3 to 20 characters" autoComplete="nickname" className={FIELD} />
          {error && <Note tone="bad">{error}</Note>}
          <Button variant="primary" type="submit" disabled={busy || name.trim().length < 3} className="min-h-12">Play</Button>
        </form>
      )}
      {view === 'back' && (
        <form className="grid gap-3" onSubmit={e => { e.preventDefault(); void restore(); }}>
          <p className="copy text-fg-2">Type the 16-character code you kept.</p>
          <input value={code} onChange={e => setCode(e.target.value.toUpperCase())} maxLength={24} aria-label="Backup code" placeholder="XXXX-XXXX-XXXX-XXXX" autoComplete="off" autoCapitalize="characters" className={cx(FIELD, 'tracking-[0.06em]')} />
          {error && <Note tone="bad">{error}</Note>}
          <Button variant="primary" type="submit" disabled={busy || code.replace(/[^A-Z0-9]/g, '').length !== 16} className="min-h-12">Bring it back</Button>
          <button type="button" onClick={() => { setView('new'); setError(''); }} className="min-h-11 font-semibold text-cyan">Start fresh instead</button>
        </form>
      )}
    </Sheet>
  );
}

interface Account { google: boolean; code: boolean; canGoogle: boolean }

/** Linking this device's team to a Google account, now or later. */
function GooglePanel({ acc, reload }: { acc: Account; reload: () => void }) {
  const { api, signIn } = useFantasy();
  const [two, setTwo] = useState<{ credential: string; other: string; clubs: string[] } | null>(null), [note, setNote] = useState<{ bad?: true; text: string } | null>(null), [busy, setBusy] = useState(false);
  const send = async (credential: string, how?: 'join' | 'leave') => {
    setBusy(true); setNote(null);
    const r = await api<{ linked?: true; me: Me; token: string } | { other: string; clubs: string[] }>({ op: 'google', credential, ...(how ? { how } : {}) });
    setBusy(false);
    if (failed(r)) return setNote({ bad: true, text: r.error });
    if ('other' in r) return setTwo({ credential, other: r.other, clubs: r.clubs });
    setTwo(null); signIn({ me: r.me, token: r.token }); reload();
    setNote({ text: how === 'leave' ? `You’re playing as ${r.me.name}` : 'Linked. Sign in with Google on any device to play' });
  };
  const unlink = async () => { const r = await api<{ ok: true }>({ op: 'unlink' }); if (failed(r)) setNote({ bad: true, text: r.error }); else { setNote({ text: 'Unlinked' }); reload(); } };
  return (
    <>
    <FramePanel className="grid gap-3 p-5">
      <SectionTitle size="md" title="Google" />
      <p className="copy text-fg-2">{acc.google ? 'Linked. Sign in with Google on another device and your teams are there.' : 'Link a Google account and your teams follow you to any device. We don’t keep your Google name, email or photo.'}</p>
      {acc.google ? <Button onClick={() => void unlink()}>Unlink Google</Button> : <GoogleButton onToken={c => void send(c)} />}
      {note && <Note tone={note.bad ? 'bad' : 'good'}>{note.text}</Note>}
    </FramePanel>
      {/* outside the panel: its cut corners would cut the sheet too */}
      <Sheet open={!!two} onClose={() => setTwo(null)} title="You already play" sub={two && `As ${two.other}`}>
        <p className="copy text-fg-2">That Google account has teams here already. Bring this device’s teams and leagues into it? Where both have a team, the one saved as {two?.other} stays.</p>
        {!!two?.clubs.length && <p className="copy mt-2 text-fg-2">You own two clubs in {two.clubs.join(' and ')}. You keep the one bought as {two.other}, and the computer runs the other.</p>}
        {note?.bad && <Note tone="bad" className="mt-3">{note.text}</Note>}
        <div className="mt-4 grid gap-3">
          <Button variant="primary" disabled={busy} onClick={() => two && void send(two.credential, 'join')}>Bring them together</Button>
          <Button disabled={busy} onClick={() => two && void send(two.credential, 'leave')}>Just switch to {two?.other}</Button>
          {!acc.code ? null : <p className="copy text-sm text-muted">If you just switch, this device’s teams stay under its backup code.</p>}
        </div>
      </Sheet>
    </>
  );
}

/** /fantasy/me: the name, a new backup code, and leaving this device. */
export function MyAccount() {
  const { me, api, signIn, ask } = useFantasy();
  const [name, setName] = useState(''), [note, setNote] = useState<{ bad?: true; text: string } | null>(null), [code, setCode] = useState(''), [sure, setSure] = useState<'code' | 'out' | null>(null);
  const [acc, setAcc] = useState<Account | null>(null);
  const load = useCallback(() => { void api<Account>({ op: 'account' }).then(r => { if (!failed(r)) setAcc(r); }); }, [api]);
  useEffect(() => { setName(me?.name ?? ''); }, [me?.name]);
  useEffect(() => { if (me) load(); }, [me, load]);
  if (!me) return (
    <FramePanel className="grid max-w-lg gap-3 p-5">
      <SectionTitle as="h1" title="No team on this device" />
      <p className="copy text-fg-2">Pick a name to start, or bring your team back with its backup code.</p>
      <Button variant="primary" onClick={() => ask({ why: 'This is the name others see in the tables.' })}>Play</Button>
    </FramePanel>
  );
  const rename = async () => {
    const r = await api<{ me: Me }>({ op: 'rename', name });
    if (failed(r)) return setNote({ bad: true, text: r.error });
    signIn({ me: r.me, token: JSON.parse(localStorage.getItem('dugout:fantasy') ?? '{}').token });
    setNote({ text: 'Saved' });
  };
  const fresh = async () => {
    setSure(null);
    const r = await api<{ code: string }>({ op: 'code' });
    if (failed(r)) setNote({ bad: true, text: r.error }); else { setCode(r.code); load(); }
  };
  return (
    <div className="grid max-w-lg gap-4">
      <SectionTitle as="h1" title="You" sub={acc?.google ? 'Linked to Google' : 'Saved to this device'} />
      <FramePanel as="form" className="grid gap-3 p-5" onSubmit={(e: React.FormEvent) => { e.preventDefault(); void rename(); }}>
        <label className="grid gap-1.5 text-sm font-semibold text-fg-2">Display name<input value={name} onChange={e => setName(e.target.value)} maxLength={20} className={FIELD} /></label>
        {note && <Note tone={note.bad ? 'bad' : 'good'}>{note.text}</Note>}
        <Button type="submit" disabled={name.trim().length < 3 || name.trim() === me.name}>Save name</Button>
      </FramePanel>
      <FramePanel className="grid gap-3 p-5">
        <SectionTitle size="md" title="Backup code" />
        <p className="copy text-fg-2">{acc && !acc.code ? 'A code gets you back in without Google.' : 'Lost it? Get a new one. The old one stops working.'}</p>
        <Button onClick={() => (acc && !acc.code ? void fresh() : setSure('code'))}>{acc && !acc.code ? 'Get a backup code' : 'New backup code'}</Button>
      </FramePanel>
      {CLIENT && acc && (acc.canGoogle || acc.google) && <GooglePanel acc={acc} reload={load} />}
      <FramePanel className="grid gap-3 p-5">
        <SectionTitle size="md" title="Leave this device" />
        <p className="copy text-fg-2">{acc?.google ? 'Sign in with Google to come back.' : 'Without your backup code you can’t get your teams back.'}</p>
        <Button onClick={() => setSure('out')}>Sign out here</Button>
      </FramePanel>
      <Sheet open={!!code} onClose={() => setCode('')} title="Keep this code" foot={<Button variant="primary" className="w-full" onClick={() => setCode('')}>I’ve kept it</Button>}>{code && <BackupCode code={code} name={me.name} />}</Sheet>
      <Sheet open={!!sure} onClose={() => setSure(null)} title={sure === 'out' ? 'Sign out here?' : 'Replace your code?'}>
        <p className="copy text-fg-2">{sure === 'out' ? `Your teams stay on the server. ${acc?.google ? 'Sign in with Google, or use' : 'You need'} your backup code to get back to them.` : 'The code you have now will stop working.'}</p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <Button onClick={() => setSure(null)}>Cancel</Button>
          <Button variant="primary" onClick={() => { if (sure === 'code') void fresh(); else { setSure(null); void api({ op: 'signOut' }).then(() => signIn(null)); } }}>{sure === 'out' ? 'Sign out' : 'New code'}</Button>
        </div>
      </Sheet>
    </div>
  );
}
