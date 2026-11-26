import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Layers, RotateCcw, Shuffle, X } from 'lucide-react';
import { get } from '../../lib/api';
import { postOrQueue } from '../../lib/offline';
import type { Word } from '../../lib/types';
import { Button, Card, ErrorState, ProgressBar, Segmented, Spinner, SpeakButton, clsx } from '../ui';
import { WordCard } from './WordCard';

type Mode = 'random' | 'all';
type Level = 'any' | 'B1' | 'B1+' | 'B2' | 'B2+' | 'C1';
type Direction = 'word' | 'meaning';

interface Setup {
  mode: Mode;
  level: Level;
  count: number;
  direction: Direction;
}

const DEFAULT_SETUP: Setup = { mode: 'random', level: 'any', count: 20, direction: 'word' };

function query(s: Setup, round: number) {
  const sp = new URLSearchParams({ mode: s.mode });
  if (s.level !== 'any') sp.set('level', s.level);
  if (s.mode === 'random') sp.set('count', String(s.count));
  sp.set('r', String(round)); // forces a fresh random draw for each round
  return `/vocab/course-cards?${sp.toString()}`;
}

/** Self-check flashcards over every word in the course: random draws or the whole list in course order. */
export function CourseCards({ onClose }: { onClose: () => void }) {
  const [setup, setSetup] = useState<Setup>(DEFAULT_SETUP);
  const [started, setStarted] = useState<{ setup: Setup; round: number } | null>(null);
  const [retry, setRetry] = useState<Word[] | null>(null);

  if (!started && !retry) {
    return <SetupScreen setup={setup} onChange={setSetup} onStart={() => setStarted({ setup, round: Date.now() })} onClose={onClose} />;
  }
  if (retry) {
    return (
      <Deck
        key={`retry-${retry.length}-${retry[0]?.id}`}
        words={retry}
        direction={setup.direction}
        title="Words to practise again"
        onExit={() => {
          setRetry(null);
          setStarted(null);
        }}
        onRetry={(w) => setRetry(w)}
        onNewRound={() => {
          setRetry(null);
          setStarted({ setup, round: Date.now() });
        }}
      />
    );
  }
  return (
    <Loader
      key={started!.round}
      setup={started!.setup}
      round={started!.round}
      onBack={() => setStarted(null)}
      onRetry={(w) => setRetry(w)}
      onNewRound={() => setStarted({ setup: started!.setup, round: Date.now() })}
    />
  );
}

function SetupScreen({ setup, onChange, onStart, onClose }: { setup: Setup; onChange: (s: Setup) => void; onStart: () => void; onClose: () => void }) {
  const set = <K extends keyof Setup>(k: K, v: Setup[K]) => onChange({ ...setup, [k]: v });
  return (
    <div className="mx-auto max-w-xl">
      <button type="button" onClick={onClose} className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-text">
        <ArrowLeft className="size-4" /> Back to my words
      </button>
      <Card>
        <div className="mb-4 flex items-center gap-2">
          <Layers className="size-5 text-primary" />
          <h2 className="text-lg font-bold">Word cards</h2>
        </div>
        <p className="mb-4 text-sm text-muted">Check yourself on words from the whole course. Look at a card, say the answer to yourself, flip it, then tell the app if you knew it. Words you mark “I knew it” count as a review and move forward in your spaced-repetition progress; “Not yet” changes nothing.</p>

        <div className="space-y-4">
          <div>
            <div className="mb-1.5 text-sm font-semibold">Which words?</div>
            <Segmented
              label="Which words"
              value={setup.mode}
              onChange={(v) => set('mode', v)}
              options={[
                { value: 'random', label: 'Random words', hint: 'A different mix each time' },
                { value: 'all', label: 'All words', hint: 'Every word, in course order' },
              ]}
            />
          </div>

          <div>
            <div className="mb-1.5 text-sm font-semibold">Level</div>
            <Segmented
              label="Level"
              value={setup.level}
              onChange={(v) => set('level', v)}
              options={[
                { value: 'any', label: 'All levels' },
                { value: 'B1', label: 'B1' },
                { value: 'B1+', label: 'B1+' },
                { value: 'B2', label: 'B2' },
                { value: 'B2+', label: 'B2+' },
                { value: 'C1', label: 'C1' },
              ]}
            />
          </div>

          {setup.mode === 'random' && (
            <div>
              <div className="mb-1.5 text-sm font-semibold">How many cards?</div>
              <Segmented
                label="How many cards"
                value={String(setup.count)}
                onChange={(v) => set('count', Number(v))}
                options={[10, 20, 50, 100, 200].map((n) => ({ value: String(n), label: `${n} cards` }))}
              />
            </div>
          )}

          <div>
            <div className="mb-1.5 text-sm font-semibold">Card front</div>
            <Segmented
              label="Card front"
              value={setup.direction}
              onChange={(v) => set('direction', v)}
              options={[
                { value: 'word', label: 'English word', hint: 'Recall the meaning' },
                { value: 'meaning', label: 'Meaning (Mongolian)', hint: 'Recall the English word' },
              ]}
            />
          </div>
        </div>

        <Button className="mt-5" block size="lg" icon={setup.mode === 'random' ? <Shuffle className="size-4" /> : <Layers className="size-4" />} onClick={onStart}>
          Start cards
        </Button>
      </Card>
    </div>
  );
}

function Loader({ setup, round, onBack, onRetry, onNewRound }: { setup: Setup; round: number; onBack: () => void; onRetry: (w: Word[]) => void; onNewRound: () => void }) {
  const data = useQuery({
    queryKey: ['vocab', 'course-cards', setup.mode, setup.level, setup.count, round],
    queryFn: () => get<{ total: number; words: Word[] }>(query(setup, round)),
    staleTime: Infinity,
    gcTime: 0,
  });
  if (data.isLoading) return <Spinner />;
  if (data.error) return <ErrorState error={data.error} onRetry={() => data.refetch()} />;
  const words = data.data?.words ?? [];
  if (words.length === 0) {
    return (
      <Card>
        <p className="mb-3">No course words found for this choice.</p>
        <Button variant="secondary" onClick={onBack}>
          Change choice
        </Button>
      </Card>
    );
  }
  const title = setup.mode === 'random' ? `${words.length} random words${setup.level === 'any' ? '' : ` · ${setup.level}`}` : `All words${setup.level === 'any' ? '' : ` · ${setup.level}`} (${words.length})`;
  return <Deck words={words} direction={setup.direction} title={title} onExit={onBack} onRetry={onRetry} onNewRound={onNewRound} />;
}

function Deck({ words, direction, title, onExit, onRetry, onNewRound }: { words: Word[]; direction: Direction; title: string; onExit: () => void; onRetry: (w: Word[]) => void; onNewRound: () => void }) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [known, setKnown] = useState<Set<string>>(new Set());
  const [missed, setMissed] = useState<Word[]>([]);
  const done = index >= words.length;
  const word = words[index];
  const qc = useQueryClient();

  // When a round ends, refresh the word counts and lists so the new progress shows up.
  useEffect(() => {
    if (done) void qc.invalidateQueries({ queryKey: ['vocab'] });
  }, [done, qc]);

  const answer = useCallback(
    (knew: boolean) => {
      if (!word) return;
      if (knew) {
        setKnown((k) => new Set(k).add(word.id));
        // "I knew it" counts as a good review: the word joins (or moves forward in) spaced repetition.
        void postOrQueue('/review/grade', { vocabId: word.id, grade: 'good', mode: 'flashcard', source: 'review' }).catch(() => undefined);
      } else setMissed((m) => (m.some((x) => x.id === word.id) ? m : [...m, word]));
      setFlipped(false);
      setIndex((i) => i + 1);
    },
    [word],
  );

  useEffect(() => {
    if (done) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (e.key === ' ' || e.key === 'Enter') {
        if (t && t.tagName === 'BUTTON') return; // let a focused button handle its own activation
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && e.key === 'ArrowRight') answer(true);
      else if (flipped && e.key === 'ArrowLeft') answer(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [done, flipped, answer]);

  const front = useMemo(() => {
    if (!word) return null;
    if (direction === 'word') {
      return (
        <>
          <div className="flex items-center justify-center gap-2">
            <span className="text-3xl font-bold tracking-tight sm:text-4xl">{word.word}</span>
            <SpeakButton text={word.word} />
          </div>
          <div className="mt-2 flex items-center justify-center gap-3 text-sm text-muted">
            {word.pos && <span className="italic">{word.pos}</span>}
            {word.ipa && <span className="font-mono text-[13px]">{word.ipa}</span>}
          </div>
        </>
      );
    }
    return (
      <>
        <p lang={word.mongolian ? 'mn' : 'en'} className="text-2xl font-semibold leading-snug sm:text-3xl">
          {word.mongolian ?? word.definition}
        </p>
        {word.pos && <div className="mt-2 text-sm italic text-muted">{word.pos}</div>}
      </>
    );
  }, [word, direction]);

  if (done) {
    const pct = Math.round((known.size / words.length) * 100);
    return (
      <div className="mx-auto max-w-xl">
        <Card className="text-center">
          <h2 className="text-xl font-bold">Round finished</h2>
          <p className="mt-1 text-muted">{title}</p>
          <div className="my-5 text-5xl font-bold tabular-nums">{pct}%</div>
          <p className="text-sm">
            You knew <strong>{known.size}</strong> of <strong>{words.length}</strong> words.
          </p>
          {missed.length > 0 && (
            <div className="mt-5 text-left">
              <div className="mb-2 text-sm font-semibold">Words to practise ({missed.length})</div>
              <ul className="max-h-64 space-y-1.5 overflow-y-auto">
                {missed.map((w) => (
                  <li key={w.id} className="flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                    <span className="font-semibold">{w.word}</span>
                    <span lang="mn" className="truncate text-muted">
                      {w.mongolian ?? w.definition}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-6 grid gap-2 sm:grid-cols-2">
            {missed.length > 0 && (
              <Button variant="soft" icon={<RotateCcw className="size-4" />} onClick={() => onRetry(missed)}>
                Practise missed words
              </Button>
            )}
            <Button icon={<Shuffle className="size-4" />} onClick={onNewRound}>
              New round
            </Button>
            <Button variant="secondary" className={clsx(missed.length === 0 && 'sm:col-span-2')} onClick={onExit}>
              Change options
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-3 flex items-center justify-between gap-3">
        <button type="button" onClick={onExit} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-text">
          <ArrowLeft className="size-4" /> Options
        </button>
        <div className="truncate text-sm text-muted">{title}</div>
        <div className="text-sm font-semibold tabular-nums">
          {index + 1} / {words.length}
        </div>
      </div>
      <ProgressBar value={index / words.length} size="sm" label="Round progress" />

      {!flipped ? (
        <button
          type="button"
          onClick={() => setFlipped(true)}
          className="mt-4 flex min-h-72 w-full flex-col items-center justify-center rounded-3xl bg-surface p-6 text-center ring-1 ring-border transition hover:ring-primary/60"
          aria-label="Show the answer"
        >
          {front}
          <span className="mt-8 text-sm text-muted">Tap to flip · Space</span>
        </button>
      ) : (
        <div className="mt-4">
          <WordCard word={word!} />
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-3">
        {flipped ? (
          <>
            <Button variant="secondary" size="lg" icon={<X className="size-5" />} onClick={() => answer(false)}>
              Not yet
            </Button>
            <Button variant="success" size="lg" icon={<Check className="size-5" />} onClick={() => answer(true)}>
              I knew it
            </Button>
          </>
        ) : (
          <Button className="col-span-2" size="lg" onClick={() => setFlipped(true)}>
            Show answer
          </Button>
        )}
      </div>
      {flipped && <p className="mt-2 text-center text-xs text-muted">Keyboard: ← not yet · → I knew it</p>}
    </div>
  );
}
