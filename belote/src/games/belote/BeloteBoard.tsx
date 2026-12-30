import './theme.css';
import { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import PlayingCard from '../../components/PlayingCard';
import VoiceControls from '../../components/VoiceControls';
import Confetti from '../../components/Confetti';
import ReactionPicker from '../../components/ReactionPicker';
import Avatar from '../../components/Avatar';
import TableSeat from '../../components/TableSeat';
import SoundButton from '../../components/SoundButton';
import RulesSheet from '../../components/RulesSheet';
/**
 * A button the whole table has to press. Everyone still present must agree
 * before the recap is dismissed — nobody should have the score whipped away
 * mid-read — with the timer as the backstop for a table that never all clicks.
 *
 * Pressing it again takes the agreement back, right up until the last player
 * agrees: a tap made by reflex should not cost you the rest of the recap.
 *
 * It lives in components/ rather than here because the waiting room now shows
 * the very same rematch tally, and two copies of it would drift apart.
 */
import ConsentButton from '../../components/ConsentButton';
import Count from '../../components/Count';
import MicIcon from '../../components/MicIcon';
import { loadDeck } from '../../lib/cards';
import CardFace from '../../components/CardFace';
import * as sfx from '../../lib/sfx';
import * as voice from '../../lib/voice';
import {
  Box, OPPONENT_SCALE, Placement, cardSize, cutPilePoint, dealOrder, deckPoint,
  deckCardSize, handCardSize, handPlacement, handVisibleHeight, isNarrowBoard, opponentPlacement,
  restOrder, seatPoint, trickCardSize, trickPlacement, turnedCardSize, turnedPlacement, visualOf,
} from './geometry';
import { useMedia } from '../../lib/media';
import { emit } from '../../socket';
import { pushToast, useApp } from '../../store';
import {
  RANK_LABEL, RANK_SPOKEN, SUIT_LABEL, SUIT_SYMBOL,
  type Card, type GameEvent, type Reaction, type RoomView, type Suit,
} from '../../types';
import type { BeloteView } from './view';

const ALL_SUITS: Suit[] = ['S', 'H', 'D', 'C'];

// ── Table measurement ────────────────────────────────────────────────────────

function useBox(ref: React.RefObject<HTMLElement>): Box {
  const [box, setBox] = useState<Box>({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setBox({ width, height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);

  return box;
}

// ── Screen ───────────────────────────────────────────────────────────────────

interface Rendered {
  key:       string;
  card:      Card | null;
  placement: Placement;
  faceUp:    boolean;
  playable:  boolean;
  muted:     boolean;
  from:      { x: number; y: number } | null;
  width:     number;
  height:    number;
  delay?:    number;
  dealIn?:   boolean;
  onPlay?:   () => void;
}

export default function BeloteBoard() {
  // The store holds whatever game is running; this board only ever renders when
  // App has matched `kind` against the registry, so the narrowing is sound here
  // and nowhere else.
  const game    = useApp((s) => s.game) as BeloteView;
  const events  = useApp((s) => s.gameEvents);
  const seq     = useApp((s) => s.gameSeq);
  const instant = useApp((s) => s.gameInstant);
  // Read from the store, never from local state: this button, the side panel
  // and the lobby panel all describe the same live microphone.
  const inVoice  = useApp((s) => s.voice.joined);
  const micMuted = useApp((s) => s.voice.micMuted);
  const voiceRoster   = useApp((s) => s.voice.roster);
  const voiceSpeaking = useApp((s) => s.voice.speaking);
  const voiceEnabled  = useApp((s) => s.voiceEnabled);

  // Which SEATS are talking. The roster is the only place that maps a voice back
  // to a chair, and a muted mic never lights anything up whatever the last
  // audio level said.
  const speakingSeats = useMemo(
    () => new Set(
      voiceRoster
        .filter((m) => !m.micMuted && voiceSpeaking.includes(m.voiceId))
        .map((m) => m.seat)
    ),
    [voiceRoster, voiceSpeaking]
  );
  // The pause belongs to the room, not to the deal: the deal is frozen exactly
  // as it was, which is the whole point.
  const room    = useApp((s) => s.room);

  const tableRef = useRef<HTMLDivElement>(null);
  const box = useBox(tableRef);
  // The bid prompt is not part of the column any more — it floats over the felt,
  // so the board keeps its full size instead of being squeezed into whatever is
  // left. Its height is measured because the turn-up has to lift clear of it.
  const bidRef = useRef<HTMLDivElement>(null);
  const bidBox = useBox(bidRef);

  const [deckReady, setDeckReady] = useState(false);
  const [busy, setBusy]           = useState(false);
  const [bubbles, setBubbles]     = useState<Record<number, string>>({});
  const [gathering, setGathering] = useState(false);
  const [peeking, setPeeking]     = useState(false);
  /** Stages of the cut, before a single card is handed out. */
  const [cutStage, setCutStage]   = useState<'idle' | 'split' | 'merged' | 'moving' | 'deal'>('idle');
  const [cutBy, setCutBy]         = useState<number | null>(null);
  /** The turn-up on its way into the taker's hand. */
  const [turnedFly, setTurnedFly] = useState<'idle' | 'flying' | 'gone'>('idle');
  /** The card the taker picked up. Kept for the whole deal — the side panel
   *  still names it long after the banner has gone. */
  const [tookWith, setTookWith]   = useState<Card | null>(null);
  /** True for a few seconds after a take, while the banner is up. */
  const [takeNotice, setTakeNotice] = useState(false);
  const [menuOpen, setMenuOpen]   = useState(false);
  /** The four faces, and the one this player just threw at the table. */
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reactions, setReactions]   = useState<Record<number, Reaction>>({});
  const reactTimers = useRef<Set<number>>(new Set());
  /** Every way out of a running game, gathered into one panel. */
  const [exitOpen, setExitOpen]   = useState(false);
  /** Les règles du jeu, lisibles sans quitter la table. */
  const [rulesOpen, setRules] = useState(false);
  const bubbleTimers = useRef<Set<number>>(new Set());
  const restTimers   = useRef<Set<number>>(new Set());

  useEffect(() => { loadDeck().then(() => setDeckReady(true)).catch(() => setDeckReady(true)); }, []);

  const you    = game.you;
  const mySeat = you?.seat ?? null;
  const myTurn = you !== null && game.turn === you.seat;
  const us     = you?.team ?? 0;
  const them   = 1 - us;

  // ── Announcements ──────────────────────────────────────────────────────────
  // Driven by the event feed, not by the snapshot: a bid is a moment, and the
  // snapshot has already moved on by the time it reaches us.
  // A batch that deals cards tells us whether this deal was cut. The opening
  // deal of a match carries no cut event: the pack was just shuffled.
  useEffect(() => {
    const batch = events as GameEvent[];
    if (batch.some((e) => e.t === 'dealt')) {
      const cut = batch.find((e) => e.t === 'cut');
      setCutBy(cut && cut.t === 'cut' ? cut.by : null);
    }
  }, [seq, events]);

  useEffect(() => {
    if (instant || events.length === 0) return;

    for (const event of events as GameEvent[]) {
      let text: string | null = null;
      let seat = -1;

      if (event.t === 'bid') {
        seat = event.seat;
        text = event.action === 'pass'
          ? 'Je passe'
          : `Je prends ${event.suit ? SUIT_SYMBOL[event.suit] : ''}`;
      } else if (event.t === 'redeal') {
        // No seat to hang it on, but the table must not silently reshuffle.
        continue;
      } else if (event.t === 'belote') {
        seat = event.seat;
        text = event.step === 1 ? 'Belote !' : 'Rebelote !';
      }

      if (text === null) continue;
      const message = text;
      const target  = seat;
      setBubbles((b) => ({ ...b, [target]: message }));

      // The timer must NOT be cancelled by this effect's cleanup: the next state
      // message re-runs the effect, and clearing then left every bubble pinned
      // to the table for the rest of the deal.
      const handle = window.setTimeout(() => {
        bubbleTimers.current.delete(handle);
        setBubbles((b) => {
          if (b[target] !== message) return b;
          const next = { ...b };
          delete next[target];
          return next;
        });
      }, event.t === 'belote' ? 2400 : 2800);
      bubbleTimers.current.add(handle);
    }
  }, [seq, events, instant]);

  // Only on unmount.
  useEffect(() => () => { bubbleTimers.current.forEach(clearTimeout); }, []);

  // ── Reactions ──────────────────────────────────────────────────────────────
  // Same feed as the announcements and the same trap: the timer must survive
  // this effect's cleanup, or the next state message would strand every face on
  // the table. `instant` keeps a reconnection from replaying them.
  useEffect(() => {
    if (instant || events.length === 0) return;

    for (const event of events as GameEvent[]) {
      if (event.t !== 'react') continue;
      const { seat, kind } = event;
      setReactions((r) => ({ ...r, [seat]: kind }));

      const handle = window.setTimeout(() => {
        reactTimers.current.delete(handle);
        setReactions((r) => {
          if (r[seat] !== kind) return r;
          const next = { ...r };
          delete next[seat];
          return next;
        });
      }, 2600);
      reactTimers.current.add(handle);
    }
  }, [seq, events, instant]);

  useEffect(() => () => { reactTimers.current.forEach(clearTimeout); }, []);

  // ── The cut ────────────────────────────────────────────────────────────────
  // Between deals the pack is never shuffled: the player to the dealer's right
  // cuts it, the bottom half is lifted onto the other pile, and the stack
  // travels to the dealer.
  // Showing that is what makes the pack feel like an object rather than a
  // random generator.
  useEffect(() => {
    if (game.phase !== 'dealing') { setCutStage('idle'); return; }
    if (instant) { setCutStage('deal'); return; }

    // No cut on the opening deal — the pack goes straight to the dealer.
    if (cutBy === null) {
      setCutStage('moving');
      const t = window.setTimeout(() => setCutStage('deal'), 600);
      return () => clearTimeout(t);
    }

    setCutStage('split');
    const timers = [
      window.setTimeout(() => setCutStage('merged'), 1150),
      window.setTimeout(() => setCutStage('moving'),  1800),
      window.setTimeout(() => setCutStage('deal'),    2400),
    ];
    return () => timers.forEach(clearTimeout);
  }, [game.phase, instant, cutBy]);

  // ── The taker pockets the turn-up ──────────────────────────────────────────
  // The only part of the second round that needs a clock: the rest is in the
  // snapshot, but the turn-up must linger on the felt for a beat before it goes.
  useEffect(() => {
    if (instant) { setTurnedFly('idle'); return; }

    const arm = (delay: number, run: () => void) => {
      // Held outside the effect's cleanup on purpose: every state push re-runs
      // this effect, and cancelling here would strand the card mid-flight.
      const handle = window.setTimeout(() => { restTimers.current.delete(handle); run(); }, delay);
      restTimers.current.add(handle);
    };

    for (const event of events as GameEvent[]) {
      if (event.t === 'dealt') { setTurnedFly('idle'); setTookWith(null); setTakeNotice(false); }
      if (event.t === 'taken' && event.gotTurned) {
        // Let the announcement land first: the turn-up leaving the felt settles
        // the take, it does not announce it.
        arm(700,  () => setTurnedFly('flying'));
        arm(1150, () => setTurnedFly('gone'));

        // Which card was picked up. It is the turn-up in BOTH rounds — in the
        // second the taker still collects it, even though the trump they named
        // is a different suit — so the banner says the card and the suit
        // separately rather than running them into one phrase.
        if (game.turned) setTookWith(game.turned);
        setTakeNotice(true);
        arm(5200, () => setTakeNotice(false));
      }
    }
  }, [seq, events, instant, game.turned]);

  // Only on unmount.
  useEffect(() => () => { restTimers.current.forEach(clearTimeout); }, []);

  // ── Sound ──────────────────────────────────────────────────────────────────
  // Driven by the same feed as the animations, and deliberately in a separate
  // effect: a snapshot says what IS, and none of these are states — they are
  // things that just happened.
  useEffect(() => {
    if (instant) return;

    for (const event of events as GameEvent[]) {
      switch (event.t) {
        case 'cut':       sfx.cut(); break;
        // The clicks ride the same stagger as the cards, and wait out the cut
        // first: nothing is handed to anybody until the pack reaches the dealer.
        case 'dealt':     sfx.dealing(20, 0.055, cutBy === null ? 0.6 : 2.4); break;
        case 'dealtRest': sfx.dealing(12, 0.055); break;
        case 'bid':       sfx.bid(event.action === 'take'); break;
        case 'belote':    sfx.belote(); break;
        case 'played':    sfx.played(); break;
        // Matched to the sweep, which waits for the trick to be readable first.
        case 'trickEnd':  window.setTimeout(() => sfx.gathered(), 850); break;
        case 'matchEnd':  sfx.matchEnd(event.winnerTeam === us); break;
        case 'paused':    sfx.paused(); break;
        case 'resumed':   sfx.resumed(); break;
        default: break;
      }
    }
  }, [seq, events, instant, us, cutBy]);

  // ── Gathering the trick ────────────────────────────────────────────────────
  // The server holds the finished trick on screen for a beat before clearing it,
  // which is exactly the window we use to sweep the cards to the winner.
  useEffect(() => {
    if (game.phase !== 'trickEnd') { setGathering(false); return; }
    if (instant) { setGathering(true); return; }
    const timer = window.setTimeout(() => setGathering(true), 850);
    return () => clearTimeout(timer);
  }, [game.phase, game.trickNumber, instant]);

  // Reviewing the last trick ends the moment the table moves on.
  useEffect(() => {
    if (!peeking) return;
    setPeeking(false);
    void emit('game:peek', { on: false });
  }, [game.trickNumber]);

  // ── Turn clock ─────────────────────────────────────────────────────────────
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // Seul le tour se dessine en secondes : les autres échéances — la donne qui
    // tombe, le pli qu'on regarde — ne portent aucun compte à l'écran, et battre
    // pour elles ne ferait que redessiner le tapis pour rien.
    if (game.turnDeadline === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [game.turnDeadline]);

  // The device clock may be wrong, so it is corrected against the server's
  // stamp — but the offset has to be captured ONCE, when the state arrives.
  // Recomputing it on every tick makes `now + skew` collapse back to
  // `serverNow`, which is a constant: the countdown then sits there frozen.
  const skewRef = useRef(0);
  useEffect(() => { skewRef.current = game.serverNow - Date.now(); }, [game.serverNow]);

  const bidding = (game.phase === 'bidding1' || game.phase === 'bidding2') && myTurn;
  // A phone on its side has no band between the turn-up and the fan to park a
  // prompt in — but it has corners to spare, which a tall board does not.
  const bidCorner = box.height > 0 && box.height < 360;
  // No hover means no pointer: there, holding your own badge is a shortcut worth
  // having. With a mouse it would only be a trap.
  const touch = useMedia('(hover: none)');
  // Parked just above your own fan: the cards you are deciding with stay in
  // sight, and so does the card everybody is bidding on.
  const handLift = you
    ? handVisibleHeight(box, Math.max(1, you.hand.length)) + 12
    : 12;
  const layout: Box = bidding && !bidCorner && bidBox.height > 0
    ? { ...box, inset: handLift + bidBox.height + 10 }
    : box;

  async function play(cardId: string) {
    setBusy(true);
    const ack = await emit('game:play', { turnId: game.turnId, cardId });
    setBusy(false);
    if (!ack.ok) pushToast(ack.error);
  }

  async function bid(action: 'take' | 'pass', suit?: Suit) {
    setBusy(true);
    const ack = await emit('game:bid', { turnId: game.turnId, action, suit });
    setBusy(false);
    if (!ack.ok) pushToast(ack.error);
  }

  function togglePeek() {
    const next = !peeking;
    setPeeking(next);
    void emit('game:peek', { on: next });
  }

  // ── Card layout ────────────────────────────────────────────────────────────
  const cards = useMemo<Rendered[]>(() => {
    if (box.width === 0) return [];
    const size      = cardSize(layout);
    const trickSize = trickCardSize(layout);
    const deckSize  = deckCardSize(layout);
    const list: Rendered[] = [];

    // While the hand is being dealt, every card flies off the talon in the order
    // it was actually dealt: three each, then two each, starting left of the
    // dealer. `dealing` is the only phase where that stagger applies.
    const dealing   = game.phase === 'dealing' && !instant;
    // Nothing is handed out until the pack has been cut and carried over.
    const handedOut = game.phase !== 'dealing' || cutStage === 'deal';
    const deck      = deckPoint(layout, visualOf(game.dealer, mySeat));
    const STAGGER   = 0.055;
    const seatOrder = (seat: number) => ((seat - game.dealer - 1) % 4 + 4) % 4;
    const dealDelay = (seat: number, index: number) =>
      dealOrder(seatOrder(seat), index) * STAGGER;
    // The second round: one packet of three per player, same order as the first.
    // Which cards those are has to come from the server — the hand is sorted, so
    // a newcomer sits wherever its rank puts it — and it has to be known in the
    // very render that introduces the card, because a flight starts at mount.
    const justDealt = new Set(instant ? [] : you?.justDealt ?? []);
    const restDelay = (seat: number, k: number) => restOrder(seatOrder(seat), k) * STAGGER;
    const winnerVisual = game.trick.winner !== undefined
      ? visualOf(game.trick.winner, mySeat)
      : null;

    // Opponents' hands, face down.
    for (const player of game.players) {
      if (!handedOut) break;
      if (!player || player.seat === mySeat) continue;
      const visual = visualOf(player.seat, mySeat);
      for (let i = 0; i < player.cardCount; i++) {
        list.push({
          key: `back-${player.seat}-${i}`,
          card: null,
          placement: opponentPlacement(layout, visual, i, player.cardCount),
          faceUp: false,
          playable: false,
          muted: false,
          from: dealing || (!instant && i >= player.cardCount - player.justDealt) ? deck : null,
          delay: dealing
            ? dealDelay(player.seat, i)
            : !instant && i >= player.cardCount - player.justDealt
              ? restDelay(player.seat, i - (player.cardCount - player.justDealt))
              : 0,
          width:  size.width  * OPPONENT_SCALE,
          height: size.height * OPPONENT_SCALE,
        });
      }
    }

    // The pack. During the cut it is two piles beside the cutter; afterwards a
    // single stack in front of the dealer.
    if (game.turned || game.phase === 'dealing') {
      const cutting = game.phase === 'dealing'
        && (cutStage === 'split' || cutStage === 'merged')
        && cutBy !== null;

      const cutterVisual = visualOf(cutBy ?? game.dealer, mySeat);

      for (let i = 0; i < 6; i++) {
        const half: 0 | 1 = i < 3 ? 0 : 1;
        let point = deck;

        // The bottom half finishes on top of the pack, and stays there for the
        // rest of the deal. Fixing its depth once means it never dips under the
        // other pile mid-flight.
        const z = cutBy !== null && half === 0 ? 20 + i : 5 + i;

        if (cutting) {
          // One pile travels, the other waits. Two piles swapping places read
          // as a shuffle; a real cut drops the lifted half onto what is left.
          const side: 0 | 1 = half === 1 || cutStage === 'merged' ? 1 : 0;
          point = cutPilePoint(layout, cutterVisual, side);
        }

        list.push({
          key: `deck-${i}`,
          card: null,
          placement: {
            x: point.x + (i % 3) * 1.6,
            y: point.y - (i % 3) * 1.6,
            rotate: -6 + (i % 3) * 1.2,
            scale: 1,
            z,
          },
          faceUp: false,
          playable: false,
          muted: false,
          from: null,
          width:  deckSize.width,
          height: deckSize.height,
        });
      }
    }

    // The turn-up, until the taker picks it up — which we show them doing.
    if (game.turned && handedOut && turnedFly !== 'gone') {
      const taker  = turnedFly === 'flying' ? game.taker : null;
      const turned = turnedCardSize(layout);
      list.push({
        key: 'turned',
        card: game.turned,
        placement: taker !== null
          ? { ...seatPoint(layout, visualOf(taker, mySeat)), rotate: 0, scale: 0.4, z: 30 }
          : turnedPlacement(layout),
        faceUp: true,
        playable: false,
        muted: false,
        from: null,
        width:  turned.width,
        height: turned.height,
      });
    }

    // The trick, in play order: the card that opened it lies at the bottom of
    // the pile, every later one lands on top of what is already there. Stacking
    // by seat instead put a follower under the card it was answering.
    game.trick.cards.forEach(({ seat, card }, order) => {
      const visual = visualOf(seat, mySeat);
      const placement = gathering && winnerVisual !== null
        ? { ...seatPoint(layout, winnerVisual), rotate: 0, scale: 0.45, z: 60 + order }
        : trickPlacement(layout, visual, order);

      list.push({
        key: card.id,
        card,
        placement,
        faceUp: true,
        playable: false,
        muted: false,
        // Our own card already exists in the hand and simply flies over; an
        // opponent's appears, so it enters from their seat.
        from: seat === mySeat ? null : seatPoint(layout, visual),
        width:  trickSize.width,
        height: trickSize.height,
      });
    });

    // Our hand.
    if (you && handedOut) {
      const inTrick = new Set(game.trick.cards.map((c) => c.card.id));
      const hand = you.hand.filter((c) => !inTrick.has(c.id));
      // Your own hand is drawn larger than the table: the corner index on a
      // French court card is unreadable at the size the trick uses.
      const own = handCardSize(layout, hand.length);
      let freshSeen = 0;
      hand.forEach((card, index) => {
        const legal = game.phase === 'playing' && myTurn && you.legal.includes(card.id);
        list.push({
          key: card.id,
          card,
          placement: handPlacement(layout, index, hand.length),
          faceUp: true,
          playable: legal && !busy,
          muted: game.phase === 'playing' && myTurn && !legal,
          from: dealing || justDealt.has(card.id) ? deck : null,
          // The five cards already in the fan spread out straight away; only the
          // newcomers wait for the dealer to reach this seat.
          delay: dealing
            ? dealDelay(you.seat, index)
            : justDealt.has(card.id) ? restDelay(you.seat, freshSeen++) : 0,
          dealIn: dealing || justDealt.has(card.id),
          width: own.width,
          height: own.height,
          onPlay: () => void play(card.id),
        });
      });
    }

    return list;
  }, [layout, game, you, mySeat, myTurn, busy, gathering, instant, cutStage, cutBy, turnedFly]);

  // Your own badge belongs in the bottom-left corner, and on a wide board that
  // is exactly where it stays. On a narrow one the fan spans the whole width and
  // buries it, so there it rides just above the top of your own cards — and
  // climbs with them as the hand thins out and the cards grow.
  const myBadgePoint = (() => {
    const p = seatPoint(layout, 0);
    if (layout.width === 0 || !isNarrowBoard(layout)) return p;
    const count  = Math.max(1, you?.hand.length ?? 8);
    const fanTop = layout.height - handVisibleHeight(layout, count);
    // Half a badge, near enough: it is an avatar plus a name plate.
    const ceiling = layout.height * 0.58;
    return { x: p.x, y: Math.max(ceiling, Math.min(p.y, fanTop - 38)) };
  })();

  const menuButton = (
    <button
      className="side-btn"
      onClick={() => setMenuOpen(true)}
      aria-label="Informations de la partie et salon vocal"
    >
      ☰
      {/* The voice room lives in this panel now, so its presence dot does too. */}
      {inVoice && <span className="voice-dot" aria-hidden="true" />}
    </button>
  );

  return (
    <div className="game-screen game-belote">
      <div className="felt" ref={tableRef}>
        <ScorePanel game={game} us={us} them={them} />

        {box.width > 0 && game.players.map((player) => {
          if (!player) return null;
          const visual = visualOf(player.seat, mySeat);
          const point  = visual === 0 ? myBadgePoint : seatPoint(layout, visual);

          const msLeft = game.turnDeadline !== null && game.turn === player.seat
            ? Math.max(0, game.turnDeadline - (now + skewRef.current))
            : null;
          const total = game.turnTotal ?? 60000;

          return (
            <TableSeat
              key={player.seat}
              player={player}
              visual={visual}
              x={point.x}
              y={point.y}
              isTurn={game.turn === player.seat && game.phase !== 'scored'}
              isDealer={game.dealer === player.seat}
              isTaker={game.taker === player.seat}
              takerSuit={game.taker === player.seat && game.trump ? SUIT_SYMBOL[game.trump] : null}
              takerRed={game.trump === 'H' || game.trump === 'D'}
              bubble={bubbles[player.seat] ?? null}
              progress={msLeft === null ? null : 1 - Math.min(1, msLeft / total)}
              seconds={msLeft === null ? null : Math.ceil(msLeft / 1000)}
              peeking={game.peekingSeat === player.seat}
              speaking={speakingSeats.has(player.seat)}
              reaction={reactions[player.seat] ?? null}
              onReact={player.seat === mySeat ? () => setPickerOpen(true) : undefined}
              longPress={touch}
            />
          );
        })}

        {deckReady && (
          <AnimatePresence>
            {cards.map((c) => (
              <PlayingCard
                key={c.key}
                card={c.card}
                placement={c.placement}
                width={c.width}
                height={c.height}
                faceUp={c.faceUp}
                playable={c.playable}
                muted={c.muted}
                instant={instant}
                from={c.from}
                delay={c.delay}
                dealIn={c.dealIn}
                onPlay={c.onPlay}
              />
            ))}
          </AnimatePresence>
        )}

        {game.phase === 'dealing' && (
          <div className="felt-note">
            {cutStage === 'split' || cutStage === 'merged'
              ? `${cutBy !== null ? game.players[cutBy]?.name ?? '' : ''} coupe le paquet`
              : cutStage === 'moving'
                ? (cutBy === null ? 'Paquet mélangé' : 'Le paquet passe au donneur')
                : 'Distribution…'}
          </div>
        )}

        {/* The take is the pivot of the deal; it deserves a beat of its own. */}
        <AnimatePresence>
          {(game.phase === 'dealingRest' || takeNotice) && game.taker !== null && game.trump && (
            <motion.div
              className="take-banner"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.3 } }}
            >
              <motion.div
                className="take-banner-inner"
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ type: 'spring', stiffness: 260, damping: 18 }}
              >
                <span className="who">{game.players[game.taker]?.name}</span>
                <span className="what">
                  prend à{' '}
                  <em className={game.trump === 'H' || game.trump === 'D' ? 'red' : ''}>
                    {SUIT_SYMBOL[game.trump]}
                  </em>{' '}
                  {SUIT_LABEL[game.trump].toLowerCase()}
                </span>
                {/* The card off the middle of the table. Everybody leans in to
                    see which one it was, and the score bar that used to say so
                    is gone. */}
                {tookWith && (
                  <span className="took">
                    et ramasse {RANK_SPOKEN[tookWith.rank]} de{' '}
                    <em className={tookWith.suit === 'H' || tookWith.suit === 'D' ? 'red' : ''}>
                      {SUIT_SYMBOL[tookWith.suit]}
                    </em>
                  </span>
                )}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <SoundButton />

        {/* Always rendered, dimmed when we are not in the voice channel: making
            it conditional would shift the two buttons beside it mid-game. */}
        {voiceEnabled && (
        <button
          className={`mic-btn ${!inVoice ? 'idle' : micMuted ? 'off' : ''}`}
          // Not a mic switch at all until you are in the room: until then it is
          // the shortest way to the panel that holds the join button.
          onClick={() => (inVoice ? voice.setMicMuted(!micMuted) : setMenuOpen(true))}
          aria-label={!inVoice ? 'Rejoindre le salon vocal'
            : micMuted ? 'Rouvrir le micro' : 'Couper le micro'}
          title={!inVoice ? 'Rejoindre le salon vocal'
            : micMuted ? 'Rouvrir le micro' : 'Couper le micro'}
        >
          <MicIcon muted={inVoice && micMuted} />
        </button>
        )}

        {menuButton}

        <AnimatePresence>
          {pickerOpen && (
            <ReactionPicker
              onPick={(kind) => { setPickerOpen(false); void emit('game:react', { kind }); }}
              onClose={() => setPickerOpen(false)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {menuOpen && (
            <>
              {/* Clicking anywhere off the panel closes it — a cross alone is a
                  poor affordance on a table you are trying to watch. */}
              <motion.div
                className="scrim"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                onClick={() => setMenuOpen(false)}
              />
              <SidePanel
                game={game}
                room={room}
                us={us}
                them={them}
                tookWith={tookWith}
                onClose={() => setMenuOpen(false)}
                onExit={() => { setMenuOpen(false); setExitOpen(true); }}
                onRules={() => { setMenuOpen(false); setRules(true); }}
              />
            </>
          )}
        </AnimatePresence>

        {game.lastTrick && game.phase === 'playing' && (
          <LastTrickButton game={game} open={peeking} onToggle={togglePeek} />
        )}

        {peeking && game.lastTrick && (
          <LastTrick game={game} onClose={togglePeek} />
        )}

        <AnimatePresence>
          {exitOpen && (
            <ExitPanel
              youAreHost={room?.youAreHost ?? false}
              onClose={() => setExitOpen(false)}
            />
          )}
        </AnimatePresence>

        {rulesOpen && (
          <RulesSheet gameId="belote" label="Belote" onClose={() => setRules(false)} />
        )}

        {bidding && (
          <BiddingBar
            ref={bidRef}
            game={game}
            busy={busy}
            onBid={bid}
            lift={handLift}
            corner={bidCorner}
          />
        )}

        {game.phase === 'scored' && game.score && !game.finished && (
          <Recap game={game} us={us} them={them} />
        )}

        {game.finished && <MatchEnd game={game} us={us} them={them} />}
      </div>

    </div>
  );
}

// ── Side panel ───────────────────────────────────────────────────────────────

/**
 * Everything worth knowing about the running match, one tap away. The felt shows
 * what is happening; this shows where the match stands.
 */
function SidePanel({ game, room, us, them, tookWith, onClose, onExit, onRules }: {
  game: BeloteView; room: RoomView | null; us: number; them: number;
  /** The card the taker picked up. Local to the table, not part of the view. */
  tookWith: Card | null;
  onClose: () => void; onExit: () => void; onRules: () => void;
}) {
  const remaining = (side: number) => Math.max(0, game.target - game.scores[side]);
  const voiceCount = useApp((s) => s.voice.roster).length;
  const voiceEnabled = useApp((s) => s.voiceEnabled);
  const inVoice    = useApp((s) => s.voice.joined);
  // Open on its own when there is a conversation to join and we are not in it —
  // a voice room nobody notices is a voice room nobody uses.
  const [voiceOpen, setVoiceOpen] = useState(() => !inVoice || voiceCount > 0);

  return (
    <motion.aside
      className="side"
      initial={{ x: '100%' }}
      animate={{ x: 0 }}
      exit={{ x: '100%' }}
      transition={{ type: 'spring', stiffness: 320, damping: 34 }}
    >
      <header className="side-head">
        <h2>La partie</h2>
        <button className="side-close" onClick={onClose} aria-label="Fermer">×</button>
      </header>

      {/* The voice room used to live in the chat drawer, which no longer exists.
          It sits directly under the header rather than at the foot of the panel:
          it is the one thing here you might open the panel FOR, and everything
          below it — scores, facts, deal history — is reading matter. */}
      {voiceEnabled && (
      <section className={`side-voice ${voiceOpen ? 'open' : ''}`}>
        <button
          className="side-voice-head"
          onClick={() => setVoiceOpen(!voiceOpen)}
          aria-expanded={voiceOpen}
        >
          <span>🎙️ Salon vocal</span>
          <em>{voiceCount > 0 ? `${voiceCount} en ligne` : 'personne'}</em>
          <span className="chevron">▾</span>
        </button>
        {voiceOpen && <VoiceControls compact />}
      </section>
      )}

      <div className="side-scores">
        <div>
          <span>Nous</span>
          <strong>{game.scores[us]}</strong>
          <small>{remaining(us)} pour gagner</small>
        </div>
        <div>
          <span>Eux</span>
          <strong>{game.scores[them]}</strong>
          <small>{remaining(them)} pour gagner</small>
        </div>
      </div>

      <dl className="side-facts">
        <dt>Objectif</dt><dd>{game.target} points</dd>
        <dt>Donne</dt><dd>n° {game.dealNumber + 1}</dd>
        <dt>Atout</dt>
        <dd className={game.trump === 'H' || game.trump === 'D' ? 'red' : ''}>
          {game.trump ? `${SUIT_SYMBOL[game.trump]} ${SUIT_LABEL[game.trump].toLowerCase()}` : '—'}
        </dd>
        <dt>Preneur</dt>
        <dd>{game.taker !== null ? game.players[game.taker]?.name : '—'}</dd>
        {tookWith && (
          <>
            <dt>Parti avec</dt>
            <dd className={tookWith.suit === 'H' || tookWith.suit === 'D' ? 'red' : ''}>
              {RANK_LABEL[tookWith.rank]} {SUIT_SYMBOL[tookWith.suit]}
            </dd>
          </>
        )}
        {game.litigePot > 0 && (<><dt>Litige</dt><dd>{game.litigePot} points en jeu</dd></>)}
      </dl>

      <h3 className="side-sub">Donnes jouées</h3>
      {game.history.length === 0 ? (
        <p className="side-empty">La première donne est en cours.</p>
      ) : (
        <ul className="side-deals">
          {[...game.history].reverse().map((d) => (
            <DealRow key={d.deal} record={d} game={game} us={us} them={them} />
          ))}
        </ul>
      )}

      <p className="side-note">
        Les points sont arrondis à la dizaine la plus proche, chaque camp de son côté.
      </p>

      {/* One door instead of two browser dialogs: leaving, pausing and handing
          the table back to its own waiting room are the same question asked
          three ways, and they belong in the same panel. */}
      {/* Les règles, à la table. Elles ne se lisaient que depuis le salon : une
          fois la partie lancée, la question « est-ce que j’ai le droit de… »
          n’avait plus de réponse. */}
      <button className="btn ghost wide" onClick={onRules}>
        📖 Les règles
      </button>

      {!room?.paused && (
        <button className="btn ghost wide" onClick={onExit}>
          Quitter ou mettre en pause…
        </button>
      )}
    </motion.aside>
  );
}

/**
 * Every way out of a running game, in one place. It replaces two
 * `window.confirm` boxes — which on a phone are system alerts that say nothing
 * about what each choice costs, and which offered no way to keep the table
 * together.
 *
 * The three doors are deliberately different in kind: one keeps the table and
 * drops the match, one keeps both and stops the clock, one keeps neither.
 */
function ExitPanel({ youAreHost, onClose }: { youAreHost: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  /**
   * Sans chaise, aucune de ces portes n'ouvre sur quoi que ce soit : on ne met
   * pas en pause une donne qu'on ne joue pas. Un spectateur n'a qu'une sortie,
   * celle du salon.
   */
  const seated = useApp((s) => s.room?.yourSeat ?? null) !== null;
  /**
   * La partie est FINIE : il n'y a plus de donne à ramener au salon ni à geler.
   * Ces portes-là répondaient « Aucune partie en cours » devant un tableau final.
   */
  const over = useApp((s) => s.room?.phase) === 'finished';

  async function act(event: string) {
    setBusy(true);
    const ack = await emit(event);
    setBusy(false);
    if (!ack.ok) { pushToast(ack.error); return; }
    onClose();
  }

  return (
    <motion.div
      className="exit-modal"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        className="sheet exit-sheet"
        initial={{ opacity: 0, y: 20, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.97, transition: { duration: 0.14 } }}
        transition={{ type: 'spring', stiffness: 300, damping: 26 }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{!seated || over ? 'Quitter' : 'Quitter la partie'}</h2>

        {!seated ? (
          <div className="exit-choice">
            <button className="btn primary wide" disabled={busy} onClick={() => void act('room:leave')}>
              ↩ Quitter le salon
            </button>
            <small>
              Vous regardez cette partie sans y jouer. Partir ne dérange personne
              à la table, et le lien du salon vous y ramène.
            </small>
          </div>
        ) : over ? (
          <div className="exit-choice">
            <button
              className="btn primary wide"
              disabled={busy}
              onClick={() => void act('room:viewLobby')}
            >
              ↩ Revenir au salon
            </button>
            <small>
              La partie reste terminée et le tableau final reste affiché pour qui
              le lit encore. Vous gardez votre place, et la revanche vous attend
              là-bas, au même bouton.
            </small>
          </div>
        ) : youAreHost ? (
          <>
            <div className="exit-choice">
              <button
                className="btn primary wide"
                disabled={busy}
                onClick={() => void act('room:toLobby')}
              >
                ↩ Revenir au salon
              </button>
              <small>
                Tout le monde garde sa place. Vous
                pouvez changer le score cible ou remplacer un bot, puis relancer.
                La donne en cours et le score sont perdus.
              </small>
            </div>

            <div className="exit-choice">
              <button className="btn wide" disabled={busy} onClick={() => void act('game:pause')}>
                ⏸ Mettre la partie en pause
              </button>
              <small>
                La table est gelée telle quelle et conservée 30 jours. Chacun la
                retrouve depuis n’importe quel navigateur.
              </small>
            </div>
          </>
        ) : (
          <p className="sheet-sub">
            Seul l’hôte peut ramener la table au salon ou mettre la partie en pause.
          </p>
        )}

        <div className="exit-choice">
          <button
            className="btn ghost wide danger"
            disabled={busy}
            onClick={() => void act('room:leave')}
          >
            Quitter et revenir à l’accueil
          </button>
          <small>Un bot prend ta place et la partie continue sans toi.</small>
        </div>

        <button className="btn ghost wide" disabled={busy} onClick={onClose}>
          Annuler
        </button>
      </motion.div>
    </motion.div>
  );
}

/** One deal in the match summary: a headline, and the detail on demand. */
function DealRow({ record, game, us, them }: {
  record: BeloteView['history'][number]; game: BeloteView; us: number; them: number;
}) {
  const [open, setOpen] = useState(false);
  const takerName = game.players[record.takerSeat]?.name ?? '—';
  const won = record.awarded[us] > record.awarded[them];

  return (
    <li className={`deal ${open ? 'open' : ''}`}>
      <button className="deal-head" onClick={() => setOpen((o) => !o)}>
        <span className="deal-n">#{record.deal}</span>
        <span className="deal-taker">
          {takerName} <em className={record.trump === 'H' || record.trump === 'D' ? 'red' : ''}>
            {SUIT_SYMBOL[record.trump]}
          </em>
        </span>
        <span className={`deal-outcome ${record.outcome}`}>{OUTCOME_SHORT[record.outcome]}</span>
        <span className={`deal-pts ${won ? 'win' : ''}`}>
          {record.awarded[us]}–{record.awarded[them]}
        </span>
        <span className="deal-chevron" aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>

      {open && (
        <dl className="deal-detail">
          <dt>Cartes + der</dt>
          <dd>{record.cardPoints[us]} — {record.cardPoints[them]}</dd>
          {(record.belote[us] > 0 || record.belote[them] > 0) && (
            <><dt>Belote</dt><dd>{record.belote[us] || '—'} — {record.belote[them] || '—'}</dd></>
          )}
          <dt>Contrat</dt>
          <dd>{OUTCOME_LABEL[record.outcome]}</dd>
          {record.litigePotBefore > 0 && (
            <><dt>Pot repris</dt><dd>{record.litigePotBefore}</dd></>
          )}
          {record.litigePotAfter > 0 && (
            <><dt>Au litige</dt><dd>{record.litigePotAfter}</dd></>
          )}
          {/* Deliberately last and quiet: who took how many tricks explains the
              points, it is not a headline. */}
          <dt className="faint">Plis</dt>
          <dd className="faint">{record.tricksWon[us]} — {record.tricksWon[them]}</dd>
        </dl>
      )}
    </li>
  );
}

// ── Last trick ───────────────────────────────────────────────────────────────

/**
 * The reminder itself, parked on the felt: four real card faces, stacked the way
 * they landed. A button reading "Dernier pli" tells you the feature exists; this
 * tells you what the trick was, which is the thing you actually wanted.
 */
function LastTrickButton({ game, open, onToggle }: {
  game: BeloteView; open: boolean; onToggle: () => void;
}) {
  const trick = game.lastTrick!;
  const winnerName = game.players[trick.winner ?? 0]?.name ?? '';

  return (
    <button
      className={`pli ${open ? 'on' : ''}`}
      onClick={onToggle}
      aria-label={open ? 'Fermer le dernier pli' : `Dernier pli, ramassé par ${winnerName}`}
      title={open ? 'Fermer' : `Dernier pli — ${winnerName}`}
    >
      <span className="pli-label">Dernier pli</span>
      <span className="pli-stack" aria-hidden="true">
        {trick.cards.map(({ seat, card }) => (
          <span key={card.id} className={`pli-mini ${trick.winner === seat ? 'won' : ''}`}>
            <CardFace card={card.id} />
          </span>
        ))}
      </span>
    </button>
  );
}

/**
 * Reviewing the previous trick: the four cards laid out flat, big, in the order
 * they were played. Arranging them as the pile they made on the table was a
 * mistake — overlapping is what a pile does, and a review is precisely the
 * moment you need to see all four faces whole.
 * Deliberately public — the others are told you are looking, so a quiet table
 * reads as "he is checking" and not as a freeze.
 */
function LastTrick({ game, onClose }: { game: BeloteView; onClose: () => void }) {
  const trick  = game.lastTrick!;
  const winner = trick.winner ?? 0;

  return (
    <motion.div
      className="peek-panel"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <p className="peek-title">Dernier pli</p>

      <div className="peek-cards">
        {trick.cards.map(({ seat, card }, order) => {
          const won = winner === seat;
          return (
            <motion.div
              key={card.id}
              className={`peek-slot ${won ? 'won' : ''}`}
              initial={{ opacity: 0, y: 10, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ delay: 0.06 * order, type: 'spring', stiffness: 340, damping: 26 }}
            >
              <span className="peek-card">
                <CardFace card={card.id} />
              </span>
              {/* Who played it, and — for the first one — that the whole trick
                  was an answer to it. */}
              <small>{game.players[seat]?.name}{order === 0 ? ' · entame' : ''}</small>
            </motion.div>
          );
        })}
      </div>

      <p className="peek-foot">
        <b>{game.players[winner]?.name}</b> ramasse {trick.points} points
      </p>
      <p className="peek-close">Touche l’écran pour fermer</p>
    </motion.div>
  );
}

// ── Score ───────────────────────────────────────────────────────────────────

/**
 * Scores and trump, in the corner of the felt.
 *
 * This used to be a bar across the top of the screen, and the bar cost the table
 * a good centimetre of height on a phone for two numbers and a sentence. The
 * sentence — who took, and with which card — is a moment, not a state: it is
 * announced by the banner when it happens and then lives in the side panel,
 * which is where you go when you want to be reminded. What has to be readable at
 * all times is only this: our score, theirs, and the suit.
 */
function ScorePanel({ game, us, them }: { game: BeloteView; us: number; them: number }) {
  const trumpRed = game.trump === 'H' || game.trump === 'D';

  return (
    <div className="score">
      <div className="score-row">
        <span className="score-side">
          <em>Nous</em>
          <strong>{game.scores[us]}</strong>
        </span>
        <span className="score-side">
          <em>Eux</em>
          <strong>{game.scores[them]}</strong>
        </span>
      </div>
      {game.trump && (
        <span className={`score-trump ${trumpRed ? 'red' : ''}`}>{SUIT_SYMBOL[game.trump]}</span>
      )}
    </div>
  );
}

// ── Bidding ──────────────────────────────────────────────────────────────────

interface BidBarProps {
  game:  BeloteView;
  busy:  boolean;
  onBid: (action: 'take' | 'pass', suit?: Suit) => void;
  /** Pixels of your fan still on the felt — the prompt parks just above them. */
  lift:  number;
  /** No band to park in: fold into the corner of a wide, short board instead. */
  corner: boolean;
}

/**
 * The bid prompt. It floats over the felt rather than sitting in the column
 * below it: pushing the board up to make room cost a fifth of the table on a
 * phone, and the two things you need in order to answer — the card turned up in
 * the middle and the five cards in your own hand — are both ON that board.
 * So it is parked in the gap between them, and the middle of the table lifts by
 * exactly this panel's height to keep the turn-up clear of it.
 */
const BiddingBar = forwardRef<HTMLDivElement, BidBarProps>(
  function BiddingBar({ game, busy, onBid, lift, corner }, ref) {
    const turned = game.turned;
    return (
      <div
        className={`bid ${corner ? 'corner' : ''}`}
        ref={ref}
        style={{ ['--bid-lift' as string]: `${lift}px` }}
      >
        <p className="bid-title">
          {game.bidRound === 1
            ? `Prendre ${turned ? SUIT_LABEL[turned.suit].toLowerCase() : ''} comme atout ?`
            : 'Choisis un atout, ou passe.'}
        </p>

        <div className="bid-actions">
          {game.bidRound === 1 ? (
            <button className="btn primary" disabled={busy} onClick={() => onBid('take')}>
              Prendre{' '}
              <em className={turned?.suit === 'H' || turned?.suit === 'D' ? 'red' : ''}>
                {turned ? SUIT_SYMBOL[turned.suit] : ''}
              </em>
            </button>
          ) : (
            ALL_SUITS.filter((s) => s !== turned?.suit).map((suit) => (
              <button
                key={suit}
                className={`btn suit ${suit === 'H' || suit === 'D' ? 'red' : ''}`}
                disabled={busy}
                onClick={() => onBid('take', suit)}
              >
                {SUIT_SYMBOL[suit]}
              </button>
            ))
          )}
          <button className="btn ghost" disabled={busy} onClick={() => onBid('pass')}>
            Passer
          </button>
        </div>
      </div>
    );
  }
);

// ── Recap ────────────────────────────────────────────────────────────────────

const OUTCOME_SHORT: Record<string, string> = {
  made: 'rempli', down: 'dedans', capot: 'capot', litige: 'litige',
};

const OUTCOME_LABEL: Record<string, string> = {
  made:   'Contrat rempli',
  down:   'Dedans !',
  capot:  'Capot !',
  litige: 'Litige',
};

/**
 * The same four outcomes, said out loud. The neutral labels above still serve
 * the deal history, where each row already carries whose deal it was — but as
 * the headline of a recap, "Contrat rempli" leaves you working out whether that
 * is good news. The pronoun does that work.
 */
function outcomeHeadline(outcome: string, byUs: boolean): string {
  switch (outcome) {
    case 'made':  return byUs ? 'Vous avez rempli le contrat' : 'Ils ont rempli le contrat';
    case 'down':  return byUs ? 'Vous êtes dedans !' : 'Ils sont dedans !';
    case 'capot': return byUs ? 'Vous faites capot !' : 'Ils font capot !';
    default:      return 'Litige : personne ne marque';
  }
}

function Recap({ game, us, them }: { game: BeloteView; us: number; them: number }) {
  const score = game.score!;
  const takerName = game.taker !== null ? game.players[game.taker]?.name ?? '—' : '—';
  // Whose contract it was decides the pronoun in the headline. Teams are the two
  // parities of the seat number — the same rule the partner dot uses.
  const mySeat = game.you?.seat ?? null;
  const takenByUs = game.taker !== null && mySeat !== null
    && game.taker % 2 === mySeat % 2;
  const reduced = useReducedMotion();

  const hasBelote = score.belote[us] > 0 || score.belote[them] > 0;
  const hasPot    = score.litigePotBefore > 0;

  // Each line waits for the one above it, so the score assembles itself in the
  // order it was actually earned.
  const STEP = 0.42;
  let index = 0;
  const beat = () => (reduced ? 0 : (index++) * STEP);
  const cardsAt  = beat();
  const beloteAt = hasBelote ? beat() : 0;
  const tricksAt = beat();
  const potAt    = hasPot ? beat() : 0;
  const totalAt  = beat();

  const row = (at: number) => ({
    initial: { opacity: 0, x: -10 },
    animate: { opacity: 1, x: 0 },
    transition: { delay: at, type: 'spring' as const, stiffness: 320, damping: 26 },
  });

  // The chime lands with the total, not with the panel: the total is the answer.
  useEffect(() => {
    if (reduced) { sfx.dealEnd(score.awarded[us] > score.awarded[them]); return; }
    const handle = window.setTimeout(
      () => sfx.dealEnd(score.awarded[us] > score.awarded[them]),
      totalAt * 1000,
    );
    return () => clearTimeout(handle);
    // Once per recap: the deal it describes cannot change under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="verdict">
      <div className="sheet recap">
      <h2>{outcomeHeadline(score.outcome, takenByUs)}</h2>
      <p className="sheet-sub">
        {takerName} avait pris à {game.trump ? SUIT_LABEL[game.trump].toLowerCase() : '—'}.
      </p>

      <table className="recap-table">
        <thead>
          <tr><th /><th>Nous</th><th>Eux</th></tr>
        </thead>
        <tbody>
          <motion.tr {...row(cardsAt)}>
            <td>Cartes + dix de der</td>
            <td><Count value={score.cardPoints[us]} delay={cardsAt * 1000} /></td>
            <td><Count value={score.cardPoints[them]} delay={cardsAt * 1000} /></td>
          </motion.tr>
          {hasBelote && (
            <motion.tr {...row(beloteAt)}>
              <td>Belote</td>
              <td>{score.belote[us] || '—'}</td>
              <td>{score.belote[them] || '—'}</td>
            </motion.tr>
          )}
          <motion.tr {...row(tricksAt)}>
            <td>Plis</td>
            <td>{score.tricksWon[us]}</td>
            <td>{score.tricksWon[them]}</td>
          </motion.tr>
          {hasPot && (
            <motion.tr {...row(potAt)}>
              <td>Pot de litige</td><td colSpan={2}>{score.litigePotBefore}</td>
            </motion.tr>
          )}
          <motion.tr
            className="total"
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: [0.94, 1.04, 1] }}
            transition={{ delay: totalAt, duration: reduced ? 0 : 0.5, times: [0, 0.6, 1] }}
          >
            <td>Marqué</td>
            <td><Count value={score.awarded[us]} delay={totalAt * 1000} /></td>
            <td><Count value={score.awarded[them]} delay={totalAt * 1000} /></td>
          </motion.tr>
        </tbody>
      </table>

      {score.litigePotAfter > 0 && (
        <p className="sheet-sub">
          Égalité : {score.litigePotAfter} points partent au litige pour la donne suivante.
        </p>
      )}

      {/* Nothing moves on its own here: the table reads the sheet for as long
          as it wants, and the next deal waits for everybody's press. */}
      <ConsentButton
        seats={game.players}
        yourSeat={game.you?.seat ?? null}
        readySeats={game.readySeats}
        label="Donne suivante"
        onPress={() => void emit('game:continue')}
      />
      </div>
    </div>
  );
}

function MatchEnd({ game, us, them }: { game: BeloteView; us: number; them: number }) {
  const won = game.winnerTeam === us;
  const [busy, setBusy] = useState(false);

  async function act(event: string) {
    setBusy(true);
    const ack = await emit(event);
    setBusy(false);
    if (!ack.ok) pushToast(ack.error);
  }

  return (
    <div className="verdict">
      {won && <Confetti />}
      <div className="sheet recap">
      <h2>{won ? '🏆 Partie gagnée !' : 'Partie perdue'}</h2>
      <p className="sheet-sub">
        Nous {game.scores[us]} — Eux {game.scores[them]} · cible {game.target}
      </p>
      {/* Same seats, same target, straight into a new match — no trip back
          through the lobby, which is where a rematch loses its momentum. */}
      <ConsentButton
        seats={game.players}
        yourSeat={game.you?.seat ?? null}
        readySeats={game.readySeats}
        label="Revanche"
        onPress={() => void act('game:rematch')}
      />

      {/* The other door, and it moves nobody but whoever presses it: the match
          stays finished, this screen stays up for anyone still reading the
          score, and the waiting room carries the very same rematch button. The
          way out of the room altogether lives over there, one press further —
          leaving the table is not a thing to offer beside a rematch. */}
      <button className="btn wide" disabled={busy} onClick={() => void act('room:viewLobby')}>
        ↩ Revenir au salon
      </button>
      </div>
    </div>
  );
}

export { RANK_LABEL };
