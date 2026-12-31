'use client';
// "Share squad": the squad as a picture to send, or as a short message. The picture is drawn when the dialog opens,
// so by the time Share is pressed it is ready: browsers only open the share sheet straight from a tap.

import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CARD_SIZE, renderCard, type CardShape } from '../lib/drawCard';
import { savedName, saveName } from '../lib/identity';
import { cardOwner, cardText, type SquadCardModel } from '../lib/squadCard';
import { Button, FramePanel, cx } from './ui';

const SHAPES: [CardShape, string][] = [['post', 'Post'], ['wide', 'Wide']];

/** The button and its dialog. `own`: the card is the user's own squad, so they can put their name on it. */
export function ShareSquad({ card, own, disabled, waiting, className }: { card: SquadCardModel; own?: boolean; disabled?: boolean; waiting?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => { setOpen(false); button.current?.focus(); }, []);
  return (
    <>
      <Button ref={button} variant="primary" className={cx('min-h-12 !px-6 text-lg', className)} disabled={disabled} onClick={() => setOpen(true)}>{disabled && waiting ? waiting : 'Share squad'}</Button>
      {typeof document !== 'undefined' && createPortal(<AnimatePresence>{open && <ShareDialog card={card} own={!!own} onClose={close} />}</AnimatePresence>, document.body)}
    </>
  );
}

function ShareDialog({ card, own, onClose }: { card: SquadCardModel; own: boolean; onClose: () => void }) {
  const title = useId();
  const [shape, setShape] = useState<CardShape>('post');
  const [name, setName] = useState(() => { if (!own) return ''; try { return card.owner ?? savedName(); } catch { return card.owner ?? ''; } });
  const model = useMemo(() => (own ? { ...card, owner: cardOwner(name) } : card), [card, own, name]);
  const [image, setImage] = useState<{ file: File; url: string; shape: CardShape } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [said, setSaid] = useState('');

  useEffect(() => {
    let off = false;
    setFailed(false);
    // typing a name redraws once it pauses; until then there's nothing to send, so an old card can't go out
    setImage(null);
    const id = setTimeout(() => {
      renderCard(model, shape).then(blob => {
        if (off) return;
        const file = new File([blob], `dugout-${`${model.team.id} ${model.title}`.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${shape === 'wide' ? '-wide' : ''}.png`, { type: 'image/png' });
        setImage({ file, url: URL.createObjectURL(blob), shape });
      }).catch(() => { if (!off) setFailed(true); });
    }, attempt || name === (card.owner ?? '') ? 0 : 250);
    return () => { off = true; clearTimeout(id); };
  }, [model, shape, attempt, name, card.owner]);
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); }, [image]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    const was = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey, true); document.body.style.overflow = was; };
  }, [onClose]);
  useEffect(() => { if (!said) return; const id = setTimeout(() => setSaid(''), 3000); return () => clearTimeout(id); }, [said]);

  const [can] = useState(() => {
    const probe = new File([''], 'x.png', { type: 'image/png' });
    return {
      // a laptop's share sheet rarely has WhatsApp in it: there, saving or copying the picture is the quicker way
      share: window.matchMedia('(pointer: coarse)').matches && typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [probe] }),
      copy: typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function',
    };
  });
  const share = async () => {
    try { await navigator.share({ files: [image!.file] }); }
    catch (e) { if ((e as Error).name !== 'AbortError') setSaid('Couldn’t open the share sheet. Download it instead.'); }
  };
  const download = () => {
    const a = document.createElement('a');
    a.href = image!.url; a.download = image!.file.name; a.click();
    setSaid('Saved');
  };
  const copyImage = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': image!.file })]); setSaid('Image copied'); }
    catch { setSaid('Couldn’t copy the image. Download it instead.'); }
  };
  const copyText = async () => {
    try { await navigator.clipboard.writeText(cardText(model)); setSaid('Text copied'); }
    catch { setSaid('This browser won’t let us copy'); }
  };

  const { w, h } = CARD_SIZE[shape], ready = !!image;
  return (
    <div className="fixed inset-0 z-50 grid place-items-end p-2 sm:place-items-center sm:p-4" role="presentation">
      <motion.div aria-hidden="true" className="absolute inset-0 bg-[rgb(2_3_9/0.8)]" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }} />
      <motion.div role="dialog" aria-modal="true" aria-labelledby={title} className="relative w-full max-w-lg lg:max-w-4xl"
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.15 } }} transition={{ duration: 0.18 }}>
        <FramePanel className="scroll-thin max-h-[96dvh] overflow-y-auto bg-[#0a1238] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-5">
          <div className="flex items-center justify-between gap-3 pr-2">
            <h2 id={title} className="text-[24px] font-bold leading-none">Share {card.team.id}’s squad</h2>
            <Button autoFocus onClick={onClose}>Close</Button>
          </div>
          <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_260px] lg:gap-5">
            <div className="grid h-[calc(96dvh-425px)] min-h-[160px] place-items-center overflow-hidden bg-deep lg:h-[min(66dvh,620px)]">
              {image ? <img src={image.url} width={w} height={h} alt={`Squad card: ${card.team.name}, ${card.title}`} data-testid="squad-card" data-shape={image.shape} className="h-auto max-h-full w-auto max-w-full object-contain" style={{ maxHeight: 'inherit' }} />
                : failed ? <div className="p-4 text-center"><p className="font-bold">The picture couldn’t be drawn.</p><Button className="mt-3" onClick={() => setAttempt(x => x + 1)}>Try again</Button></div>
                  : <p className="font-semibold text-fg-2" role="status">Drawing the card…</p>}
            </div>
            <div className="grid content-start gap-3">
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Size">
                {SHAPES.map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={shape === k} onClick={() => setShape(k)}
                    className={cx('min-h-11 border-[1.5px] px-2 text-[15px] font-bold leading-tight', shape === k ? 'border-cyan bg-[rgb(41_182_255/0.18)]' : 'border-frame text-fg-2')}>
                    {label} <span className="text-[13px] font-semibold text-muted">{CARD_SIZE[k].w}×{CARD_SIZE[k].h}</span>
                  </button>
                ))}
              </div>
              {own && (
                <label className="flex items-center gap-3 text-sm font-semibold text-fg-2 lg:grid lg:gap-1">
                  <span className="flex-none">Your name on it</span>
                  <input value={name} maxLength={20} placeholder="No name" onChange={e => { setName(e.target.value); try { saveName(e.target.value); } catch { /* storage blocked */ } }}
                    className="min-h-11 w-full min-w-0 border-[1.5px] border-frame bg-slot px-3 text-base font-semibold text-white" />
                </label>
              )}
              <div className={cx('grid gap-2 lg:grid-cols-1', can.copy ? 'grid-cols-3' : 'grid-cols-2')}>
                {can.share && <Button variant="primary" className="col-span-full min-h-14 text-xl" disabled={!ready} onClick={share}>Share image</Button>}
                <Button variant={can.share ? 'secondary' : 'primary'} className="min-h-12 !px-1 leading-tight" disabled={!ready} onClick={download}>Download PNG</Button>
                {can.copy && <Button className="min-h-12 !px-1 leading-tight" disabled={!ready} onClick={copyImage}>Copy image</Button>}
                <Button className="min-h-12 !px-1 leading-tight" onClick={copyText}>Copy as text</Button>
              </div>
              <p className="min-h-5 text-sm font-semibold text-good" role="status">{said}</p>
            </div>
          </div>
        </FramePanel>
      </motion.div>
    </div>
  );
}
