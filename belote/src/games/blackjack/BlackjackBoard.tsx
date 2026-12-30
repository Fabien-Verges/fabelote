// ── Le tapis du blackjack ────────────────────────────────────────────────────
// Le croupier en haut, vous en bas, les autres entre les deux.
//
// LE RÉSULTAT SE LIT SUR LE TAPIS, pas dans une feuille posée par-dessus. Une
// main dure trente secondes : couvrir la table à chaque fois cacherait les seules
// cartes qui expliquent le résultat. La règle du salon tient quand même — rien
// n'avance tant que la table n'a pas pressé « Main suivante » —, seulement le
// bouton est dans le panneau, et les cartes restent visibles.

import './theme.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import PlayingCard from '../../components/PlayingCard';
import TableSeat from '../../components/TableSeat';
import ConsentButton from '../../components/ConsentButton';
import Count from '../../components/Count';
import ReactionPicker from '../../components/ReactionPicker';
import SoundButton from '../../components/SoundButton';
import ExitPanel from '../../components/ExitPanel';
import RulesSheet from '../../components/RulesSheet';
import VoiceControls from '../../components/VoiceControls';
import MicIcon from '../../components/MicIcon';
import Confetti from '../../components/Confetti';
import { loadDeck } from '../../lib/cards';
import { useBox } from '../../lib/useBox';
import * as sfx from '../../lib/sfx';
import * as voice from '../../lib/voice';
import { useMedia } from '../../lib/media';
import { promptLayout } from '../../lib/prompt';
import { visualOfN } from '../../lib/table';
import { emit } from '../../socket';
import { pushToast, useApp } from '../../store';
import type { Card, GameEvent, Reaction } from '../../types';
import {
  pointsLabel, signed, type BlackjackPlayerView, type BlackjackView, type HandView,
} from './view';
import { PILL, badgeHeight, cornered, layoutHands, tableLayout, underCards, type HandBox, type Point } from './geometry';
import Chips, { denomOf } from './Chips';

/** L'écart entre deux cartes distribuées : T_DEAL_CARD côté serveur. */
const DEAL_STEP = 0.14;

interface Rendered {
  key: string; card: Card | null; at: Point; z: number;
  width: number; height: number; delay: number; muted: boolean; active: boolean;
}

interface HandTag {
  key: string; at: Point; hand: HandView; room: number; active: boolean; low: boolean;
}

export default function BlackjackBoard() {
  const game    = useApp((s) => s.game) as BlackjackView;
  const events  = useApp((s) => s.gameEvents);
  const seq     = useApp((s) => s.gameSeq);
  const instant = useApp((s) => s.gameInstant);
  const reduced = useReducedMotion();
  const inVoice  = useApp((s) => s.voice.joined);
  const micMuted = useApp((s) => s.voice.micMuted);
  const voiceRoster   = useApp((s) => s.voice.roster);
  const voiceSpeaking = useApp((s) => s.voice.speaking);

  const speakingSeats = useMemo(
    () => new Set(
      voiceRoster
        .filter((m) => !m.micMuted && voiceSpeaking.includes(m.voiceId))
        .map((m) => m.seat),
    ),
    [voiceRoster, voiceSpeaking],
  );

  const [tableRef, box] = useBox<HTMLDivElement>();
  const [barRef, barBox] = useBox<HTMLDivElement>();
  const [deckReady, setDeckReady] = useState(false);
  const [busy, setBusy]     = useState(false);
  const [menuOpen, setMenu] = useState(false);
  const [exitOpen, setExit] = useState(false);
  const [rulesOpen, setRules] = useState(false);
  const [pickerOpen, setPicker] = useState(false);
  const [reactions, setReactions] = useState<Record<number, Reaction>>({});
  const [bubbles, setBubbles] = useState<Record<number, string>>({});
  const [now, setNow] = useState(() => Date.now());

  const mySeat = game.you?.seat ?? null;
  const count  = game.seatCount;
  const isPhone = useMedia('(max-width: 36rem)');
  // L'écart d'horloge est pris une fois, à l'arrivée de l'état. Voir PokerBoard.
  const skewRef = useRef(0);
  useEffect(() => { skewRef.current = game.serverNow - Date.now(); }, [game.serverNow]);
  const skew = skewRef.current;

  useEffect(() => { void loadDeck('belote', 'pips').then(() => setDeckReady(true)); }, []);

  useEffect(() => {
    if (game.turnDeadline === null) return;
    const handle = window.setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(handle);
  }, [game.turnDeadline]);

  const timers = useRef<Set<number>>(new Set());
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);

  useEffect(() => {
    if (instant) return;
    const later = (ms: number, run: () => void) => {
      const t = window.setTimeout(() => { run(); timers.current.delete(t); }, ms);
      timers.current.add(t);
    };
    const say = (seat: number, text: string) => {
      setBubbles((b) => ({ ...b, [seat]: text }));
      later(1700, () => setBubbles((b) => { const n = { ...b }; delete n[seat]; return n; }));
    };

    for (const event of events as GameEvent[]) {
      const e = event as unknown as Record<string, unknown>;
      const seat = e.seat as number;
      switch (e.t) {
        case 'shuffle':    sfx.cut(); break;
        case 'bet':
          if (Number(e.amount) > 0) sfx.bid(true);
          else say(seat, 'Passe');
          break;
        case 'dealt':      sfx.dealing(Number(e.count), DEAL_STEP); break;
        case 'insured':    if (Number(e.amount) > 0) say(seat, 'Assuré'); break;
        case 'reveal':
        case 'dealerCard': sfx.played(); break;
        case 'act':
          if (e.action === 'stand' || e.action === 'surrender') sfx.bid(false);
          else sfx.played();
          say(seat, e.busted ? 'Sauté !' : ({
            hit: 'Carte', stand: 'Reste', double: 'Double !', split: 'Sépare', surrender: 'Abandonne',
          }[String(e.action)] ?? ''));
          break;
        case 'settled': {
          const mine = mySeat === null ? 0 : (e.delta as number[])[mySeat];
          if (mine !== 0) sfx.dealEnd(mine > 0);
          break;
        }
        case 'ruined':     say(seat, 'Ruiné'); break;
        case 'matchEnd':
          sfx.matchEnd(mySeat !== null && game.players[mySeat]!.bank > game.startingBank);
          break;
        case 'react':
          setReactions((r) => ({ ...r, [seat]: e.kind as Reaction }));
          later(2600, () => setReactions((r) => { const n = { ...r }; delete n[seat]; return n; }));
          break;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq, instant]);

  /** La feuille finale laisse d'abord voir la dernière main. */
  const [endReady, setEndReady] = useState(false);
  useEffect(() => {
    if (!game.finished) { setEndReady(false); return; }
    if (instant || reduced) { setEndReady(true); return; }
    const t = window.setTimeout(() => setEndReady(true), 2600);
    return () => clearTimeout(t);
  }, [game.finished, instant, reduced]);

  async function act(event: string, payload?: unknown): Promise<void> {
    setBusy(true);
    const ack = await emit(event, payload);
    setBusy(false);
    if (!ack.ok) pushToast(ack.error);
  }
  const send = (action: unknown) => act('game:action', { turnId: game.turnId, action });

  const table  = useMemo(() => tableLayout(box, count), [box, count]);
  const corner = cornered(box);
  const lift   = corner ? 8 : promptLayout(box, table.ownHeight, barBox.height, true).lift;

  // ── Les cartes, et la pastille sous chaque main ────────────────────────────
  const { cards, tags, dealerPill } = useMemo(() => {
    const cards: Rendered[] = [];
    const tags: HandTag[] = [];
    const dealing = game.phase === 'dealing';
    const delayOf = (n: number) => (dealing && !instant ? n * DEAL_STEP : 0);

    const d = layoutHands(
      table.dealer.cards, table.dealer.area, table.dealer.cardMax,
      game.dealer.cards.length ? [game.dealer.cards.length] : [],
    );
    // La carte cachée garde sa clé en se retournant : elle doit tourner sur place.
    const played = game.players.filter((p) => p && p.hands.length > 0).length;
    game.dealer.cards.forEach((card, i) => cards.push({
      key: `${game.round}-d${i}`, card, at: d.hands[0].cards[i], z: 40 + i,
      width: d.width, height: d.height, muted: false, active: false,
      delay: delayOf(card?.n ?? played * 2 + 1),
    }));

    for (const player of game.players) {
      if (!player || player.hands.length === 0) continue;
      const slot = table.slots[visualOfN(player.seat, mySeat, count)];
      const laid = layoutHands(slot.cards, slot.area, slot.cardMax, player.hands.map((h) => h.cards.length));
      player.hands.forEach((hand, h) => {
        const spot: HandBox = laid.hands[h];
        const active = player.activeHand === h;
        hand.cards.forEach((card, i) => cards.push({
          key: `${game.round}-${card.n}`, card, at: spot.cards[i], z: 60 + h * 24 + i,
          width: laid.width, height: laid.height, delay: delayOf(card.n),
          muted: hand.status === 'busted' || hand.status === 'surrendered',
          active: active && player.hands.length > 1,
        }));
        tags.push({
          key: `${player.seat}-${h}`, hand, room: spot.room, active, low: slot.pill < PILL,
          at: { x: spot.x, y: underCards(slot.cards.y, laid.height, slot.pill) },
        });
      });
    }
    return {
      cards, tags,
      dealerPill: { x: table.dealer.cards.x, y: underCards(table.dealer.cards.y, d.height, PILL) },
    };
  }, [game, table, mySeat, count, instant]);

  // ── L'argent qui change de mains ───────────────────────────────────────────
  // Au paiement seulement, et une fois : une mise perdue part chez le croupier,
  // un gain en vient. Rien n'en dépend — les chiffres sont déjà justes.
  const settling = game.phase === 'scored' && !instant && !reduced;

  const turnLeft = game.turnDeadline === null ? null
    : Math.max(0, Math.round((game.turnDeadline - (now + skew)) / 1000));
  const turnFrac = game.turnDeadline === null || !game.turnTotal ? null
    : Math.min(1, Math.max(0, 1 - (game.turnDeadline - (now + skew)) / game.turnTotal));

  const ready = box.width > 0;

  return (
    <div className="game-screen game-blackjack">
      <div className="felt" ref={tableRef}>
        <div className="score">
          <div className="score-row">
            <span className="score-side"><em>Mise min.</em><strong>{game.minBet}</strong></span>
            <span className="score-side">
              <em>Main</em><strong>{game.round}{game.rounds > 0 && `/${game.rounds}`}</strong>
            </span>
          </div>
        </div>

        {ready && (game.dealer.cards.length === 0 ? (
          <p className="bj-motto" style={{ left: table.dealer.cards.x, top: Math.max(56, table.dealer.cards.y + 24) }}>
            Le blackjack paie 3 pour 2<br />Le croupier reste à 17
          </p>
        ) : (
          <span className={`bj-tag dealer ${game.dealer.points > 21 ? 'lose' : ''}`}
                style={{ left: dealerPill.x, top: dealerPill.y }}>
            Croupier
            {game.phase !== 'dealing' && (
              <b>{game.dealer.natural ? 'Blackjack' : game.dealer.points > 21 ? `${game.dealer.points} · sauté` : game.dealer.points}</b>
            )}
          </span>
        ))}

        {ready && game.players.map((player) => {
          if (!player) return null;
          const slot = table.slots[visualOfN(player.seat, mySeat, count)];
          const timed = game.turn === player.seat;
          const isTurn = player.pending || (game.phase === 'playing' && timed);
          return (
            <div key={player.seat} style={{ ['--seat-avatar' as string]: `${slot.avatar}px` }}>
              <TableSeat
                player={player}
                // Ancré par le haut pour tous, comme au poker : un seul repère.
                visual={2}
                x={slot.seat.x}
                y={slot.seat.y - badgeHeight(slot.avatar) / 2}
                isTurn={isTurn}
                isDealer={false}
                isTaker={false}
                takerSuit={null}
                takerRed={false}
                bubble={bubbles[player.seat] ?? null}
                progress={isTurn && timed ? turnFrac : null}
                seconds={isTurn && timed ? turnLeft : null}
                peeking={false}
                speaking={speakingSeats.has(player.seat)}
                reaction={reactions[player.seat] ?? null}
                onReact={player.seat === mySeat ? () => setPicker(true) : undefined}
                longPress={isPhone}
              />
              <span className={`bj-tag ${player.out ? 'out' : 'bank'} ${slot.pill < PILL ? 'low' : ''}`}
                    style={{ left: slot.bank.x, top: slot.bank.y }}>
                {player.out ? 'ruiné' : <Count value={player.bank} from={instant ? player.bank : undefined} rollDown={false} duration={420} />}
              </span>
              {/* La mise posée, tant qu'il n'y a pas de cartes pour la porter. */}
              {player.hands.length === 0 && player.bet !== null && !player.out && (
                <motion.span
                  className="bj-fly"
                  initial={instant ? false : { x: slot.seat.x - 20, y: slot.seat.y, opacity: 0 }}
                  animate={{ x: slot.cards.x - 24, y: slot.cards.y + 8, opacity: 1 }}
                  transition={{ duration: instant ? 0 : 0.28 }}
                >
                  <span className="bj-tag" style={{ position: 'static', transform: 'none' }}>
                    {player.bet > 0 ? <><Chips value={player.bet} />{player.bet}</> : 'passe'}
                  </span>
                </motion.span>
              )}
            </div>
          );
        })}

        <AnimatePresence>
          {deckReady && ready && cards.map((c) => (
            <PlayingCard
              key={c.key}
              card={c.card}
              placement={{ x: c.at.x, y: c.at.y, rotate: 0, scale: 1, z: c.z }}
              width={c.width}
              height={c.height}
              faceUp={c.card !== null}
              muted={c.muted}
              instant={instant}
              from={instant ? null : table.shoe}
              delay={c.delay}
              dealIn={c.card !== null}
              extra={c.active ? 'bj-active' : ''}
            />
          ))}
        </AnimatePresence>

        {game.phase !== 'dealing' && tags.map((t) => <Tag key={t.key} tag={t} />)}

        {settling && tags.map(({ key, at, hand }) => {
          const gain = hand.payout - hand.bet;
          if (gain === 0) return null;
          const [from, to] = gain > 0 ? [dealerPill, at] : [at, dealerPill];
          return (
            <motion.span
              key={`fly-${game.round}-${key}`}
              className="bj-fly"
              initial={{ x: from.x - 12, y: from.y - 8, opacity: 1 }}
              animate={{ x: to.x - 12, y: to.y - 8, opacity: 0 }}
              transition={{ duration: 0.75, ease: 'easeInOut', opacity: { delay: 0.55, duration: 0.2 } }}
            >
              <Chips value={Math.abs(gain)} d={16} />
            </motion.span>
          );
        })}

        <SoundButton />
        {inVoice && (
          <button
            className={`mic-btn ${micMuted ? 'off' : 'on'}`}
            onClick={() => voice.setMicMuted(!micMuted)}
            aria-label={micMuted ? 'Activer le micro' : 'Couper le micro'}
          >
            <MicIcon muted={micMuted} />
          </button>
        )}
        <button className="side-btn" onClick={() => setMenu(true)} aria-label="Menu">☰</button>

        {pickerOpen && (
          <ReactionPicker
            onPick={(kind) => { setPicker(false); void emit('game:react', { kind }); }}
            onClose={() => setPicker(false)}
          />
        )}

        <AnimatePresence>
          {menuOpen && (
            <motion.div key="scrim" className="scrim"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setMenu(false)} />
          )}
          {menuOpen && (
            <SideMenu
              key="menu"
              game={game}
              onClose={() => setMenu(false)}
              onExit={() => { setMenu(false); setExit(true); }}
              onRules={() => { setMenu(false); setRules(true); }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {exitOpen && <ExitPanel key="exit" onClose={() => setExit(false)} />}
          {rulesOpen && (
            <RulesSheet key="rules" gameId="blackjack" label="Blackjack" onClose={() => setRules(false)} />
          )}
        </AnimatePresence>

        {game.finished && endReady && (
          <MatchEnd
            game={game}
            busy={busy}
            onRematch={() => void act('game:rematch', {})}
            onLobby={() => void act('room:viewLobby', {})}
          />
        )}

        <div
          className={`bid bj-bar ${corner ? 'corner' : ''}`}
          style={{ ['--bid-lift' as string]: `${lift}px` }}
          ref={barRef}
        >
          <Prompt game={game} busy={busy} send={send}
                  onContinue={() => void act('game:continue', {})} />
        </div>
      </div>
    </div>
  );
}

/**
 * Sous une main : son total et sa mise, puis ce qu'elle a rapporté. Ce qui ne
 * tient pas tombe dans cet ordre — les jetons, puis le chiffre de la mise — et le
 * total reste toujours. Le résultat, lui, se lit encore à la couleur.
 */
function Tag({ tag: { at, hand, room, active, low } }: { tag: HandTag }) {
  const gain = hand.payout - hand.bet;
  const tone = hand.outcome === null ? (hand.status === 'busted' ? 'lose' : active ? 'active' : '')
    : gain > 0 ? 'win' : gain < 0 ? 'lose' : '';
  return (
    <span className={`bj-tag ${tone} ${room < 78 ? 'tiny' : ''} ${low ? 'low' : ''}`} style={{ left: at.x, top: at.y }}>
      <b>{pointsLabel(hand)}</b>
      {hand.outcome !== null
        ? room >= 60 && <span>{gain === 0 ? 'égalité' : signed(gain)}</span>
        : room >= 46 && <>{room >= 78 && <Chips value={hand.bet} />}<span>{hand.bet}</span></>}
    </span>
  );
}

// ── Le panneau ───────────────────────────────────────────────────────────────

type Send = (action: unknown) => Promise<void>;

function Prompt({ game, busy, send, onContinue }: {
  game: BlackjackView; busy: boolean; send: Send; onContinue: () => void;
}) {
  const you = game.you;
  const me  = you ? game.players[you.seat] : null;

  if (you?.betting) {
    return <BetPanel key={game.round} betting={you.betting} busy={busy} send={send} />;
  }

  if (you && you.insurance !== null) {
    return (
      <>
        <p className="bj-hint">Le croupier montre un as. <strong>T’assurer contre un blackjack ?</strong></p>
        <div className="bj-row">
          <button className="btn" disabled={busy} onClick={() => void send({ k: 'insurance', yes: false })}>
            Non merci
          </button>
          <button className="btn primary" disabled={busy || you.insurance === 0}
                  onClick={() => void send({ k: 'insurance', yes: true })}>
            {you.insurance === 0 ? 'Trop cher' : `Assurance · ${you.insurance}`}
          </button>
        </div>
      </>
    );
  }

  const o = you?.options;
  if (o && me) {
    const hand = me.hands[me.activeHand];
    const which = me.hands.length > 1 ? ` · main ${me.activeHand + 1} sur ${me.hands.length}` : '';
    const move = (k: string) => () => void send({ k });
    // Les cinq actions sont toujours là, grisées quand elles ne valent pas : un
    // bouton qui apparaît sous le pouce au moment d'appuyer est un piège.
    return (
      <>
        <p className="bj-hint">
          À toi : <strong>{pointsLabel(hand)}</strong> contre <strong>{game.dealer.points}</strong>{which}
        </p>
        <div className="bj-row">
          <button className="btn primary" disabled={busy} onClick={move('hit')}>Carte</button>
          <button className="btn primary" disabled={busy} onClick={move('stand')}>Rester</button>
        </div>
        <div className="bj-row">
          <button className="btn sm" disabled={busy || !o.double} onClick={move('double')}>Doubler</button>
          <button className="btn sm" disabled={busy || !o.split} onClick={move('split')}>Séparer</button>
          <button className="btn sm" disabled={busy || !o.surrender} onClick={move('surrender')}>Abandonner</button>
        </div>
      </>
    );
  }

  if (game.phase === 'scored') {
    const delta = me?.delta ?? 0;
    const idle = !me || me.hands.length === 0;
    return (
      <>
        <p className={`bj-result ${idle || delta === 0 ? '' : delta > 0 ? 'ok' : 'ko'}`}>
          {idle ? 'Main terminée' : delta === 0 ? 'Mise rendue' : signed(delta)}
        </p>
        {me?.insurance ? (
          <p className="bj-hint">
            {game.dealer.natural ? `Assurance payée : +${me.insurance * 2}` : `Assurance perdue : −${me.insurance}`}
          </p>
        ) : null}
        {!game.finished && you && (
          <ConsentButton
            seats={game.players}
            yourSeat={you.seat}
            readySeats={game.readySeats}
            label="Main suivante"
            disabled={busy}
            onPress={onContinue}
          />
        )}
      </>
    );
  }

  return <p className="bj-hint">{waitingLine(game, me)}</p>;
}

function waitingLine(game: BlackjackView, me: BlackjackPlayerView | null): string {
  if (game.phase === 'dealing') return 'Rien ne va plus…';
  if (game.phase === 'dealer')  return 'Le croupier joue…';
  if (game.phase === 'playing') return `${game.players[game.turn]?.name ?? '…'} joue…`;
  const late = game.players.flatMap((p) => (p?.pending ? [p.name] : []));
  const who = late.length > 2 ? `${late.length} joueurs` : late.join(' et ');
  return me?.out ? `Tu es ruiné. On attend ${who}…` : `On attend ${who}…`;
}

/**
 * Composer sa mise en touchant des jetons, puis la confirmer. Deux temps, pour
 * la même raison que les paliers du poker : on ne pose pas une somme par
 * accident. La mise précédente est déjà composée — rejouer pareil, c'est un doigt.
 */
function BetPanel({ betting, busy, send }: {
  betting: { min: number; max: number; suggested: number }; busy: boolean; send: Send;
}) {
  const { min, max } = betting;
  const [stake, setStake] = useState(betting.suggested);
  const picks = [1, 2, 5, 10, 50].map((n) => n * min).filter((n) => n <= max);
  const add = (n: number) => setStake((s) => Math.min(max, s + n));
  const valid = stake >= min;

  return (
    <>
      <p className="bj-hint">Faites vos jeux : touche les jetons.</p>
      <div className="bj-row picks">
        {picks.map((n) => (
          <button key={n} className="bj-pick" data-d={denomOf(n)} disabled={busy || stake >= max}
                  aria-label={`Ajouter ${n}`} onClick={() => add(n)}>
            {n}
          </button>
        ))}
        <button className="bj-pick" data-d={1000} disabled={busy || stake >= max}
                aria-label="Tout miser" onClick={() => setStake(max)}>
          Tout
        </button>
      </div>
      <div className="bj-row">
        <button className="btn ghost" disabled={busy || stake === 0} onClick={() => setStake(0)}>Effacer</button>
        <button className="btn primary grow" disabled={busy || !valid}
                onClick={() => void send({ k: 'bet', amount: stake })}>
          {valid ? `Miser ${stake}` : `Minimum ${min}`}
        </button>
        <button className="btn ghost" disabled={busy} onClick={() => void send({ k: 'bet', amount: 0 })}>Passer</button>
      </div>
    </>
  );
}

// ── Les feuilles ─────────────────────────────────────────────────────────────

/** La bourse de chacun, de la plus grosse à la plus petite, et ce qu'elle a fait. */
function Standings({ game }: { game: BlackjackView }) {
  // Une mise posée est encore à lui : sans elle, miser gros ferait perdre des places.
  const worth = (p: BlackjackPlayerView) => p.bank
    + (game.phase === 'scored' ? 0
      : (p.insurance ?? 0) + (p.hands.length ? p.hands.reduce((s, h) => s + h.bet, 0) : p.bet ?? 0));
  const rows = game.players
    .flatMap((p) => (p ? [{ p, money: worth(p) }] : []))
    .sort((a, b) => b.money - a.money);
  return (
    <table className="standings">
      <tbody>
        {rows.map(({ p, money }) => {
          const net = money - game.startingBank;
          return (
            <tr key={p.seat} className={p.isYou ? 'me' : ''}>
              <td>{p.name}</td>
              <td className="pts">{money}</td>
              <td className={`pts ${net > 0 ? 'up' : net < 0 ? 'down' : ''}`}>{signed(net)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function MatchEnd({ game, busy, onRematch, onLobby }: {
  game: BlackjackView; busy: boolean; onRematch: () => void; onLobby: () => void;
}) {
  const me  = game.you ? game.players[game.you.seat] : null;
  const net = me ? me.bank - game.startingBank : 0;
  const title = !me ? 'Partie terminée'
    : me.bank === 0 ? 'Ruiné'
    : net > 0 ? `Tu repars avec ${signed(net)}`
    : net < 0 ? 'La banque gagne' : 'Ni gagné, ni perdu';
  return (
    <div className="verdict">
      {net > 0 && <Confetti />}
      <motion.div className="sheet recap"
        initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}>
        <h2 className={net > 0 ? 'ok' : net < 0 ? 'ko' : ''}>{title}</h2>
        <p className="sheet-sub">
          {game.round} main{game.round > 1 ? 's' : ''} jouée{game.round > 1 ? 's' : ''}, {game.startingBank} jetons au départ.
        </p>
        <Standings game={game} />
        <ConsentButton
          seats={game.players}
          yourSeat={game.you?.seat ?? null}
          readySeats={game.readySeats}
          label="Revanche"
          disabled={busy}
          onPress={onRematch}
        />
        <button className="btn wide" disabled={busy} onClick={onLobby}>↩ Revenir au salon</button>
      </motion.div>
    </div>
  );
}

function SideMenu({ game, onClose, onExit, onRules }: {
  game: BlackjackView; onClose: () => void; onExit: () => void; onRules: () => void;
}) {
  return (
    <motion.aside className="side"
      initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
      transition={{ type: 'spring', stiffness: 320, damping: 34 }}>
      <header className="side-head">
        <h2>La partie</h2>
        <button className="side-close" onClick={onClose} aria-label="Fermer">×</button>
      </header>
      <VoiceControls />
      <dl className="side-facts">
        <dt>Main</dt><dd>n° {game.round}{game.rounds > 0 && ` sur ${game.rounds}`}</dd>
        <dt>Mise minimum</dt><dd>{game.minBet}</dd>
        <dt>Argent de départ</dt><dd>{game.startingBank}</dd>
      </dl>
      <Standings game={game} />
      <button className="btn ghost wide" onClick={onRules}>📖 Les règles</button>
      <button className="btn ghost wide" onClick={onExit}>Interrompre la partie…</button>
    </motion.aside>
  );
}
