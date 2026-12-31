'use client';
// A solo or shared-screen auction, once it's set up: src/app/play/page.tsx loads this when it's needed.

import { useMemo } from 'react';
import { localSaveSeason, type LocalSetup } from '../client/localSave';
import type { Control } from '../client/types';
import { useLocalRoom } from '../client/useLocalRoom';
import { useSeason } from '../client/useSeason';
import { Game } from './Game';
import { Loading } from './Loading';

const KEYS = ['1', '2', '3'];

/** The room runs in this tab, so the season's data must be here before it starts or resumes. */
export function LocalGame({ setup, onExit }: { setup: LocalSetup | null; onExit: () => void }) {
  const data = useSeason(setup ? setup.settings.season : localSaveSeason());
  if (!data) return <Loading />;
  return <LocalRoom setup={setup} onExit={onExit} />;
}

function LocalRoom({ setup, onExit }: { setup: LocalSetup | null; onExit: () => void }) {
  const client = useLocalRoom(setup);
  const controls: Control[] = useMemo(() => {
    const members = client.view?.members ?? [];
    const withTeams = members.filter(m => m.team);
    return withTeams.map((m, i) => ({ team: m.team!, memberId: m.id, key: withTeams.length > 1 ? KEYS[i] : undefined }));
  }, [client.view?.members]);
  return <Game client={client} controls={controls} onExit={onExit} />;
}
