// ── Le tapis de la coinche ───────────────────────────────────────────────────
// Même architecture que celui de la belote — une seule div .felt, tout y est
// positionné en absolu depuis une géométrie pure, et les cartes sont une liste
// plate dont l'identité porte l'animation — mais c'est un fichier à part, et
// c'est le but : une retouche ici ne peut pas déplacer une carte de belote.
//
// Ce que la coinche a en propre et qui justifie ce board :
//
//   les enchères   annoncer un nombre ET un contrat, coincher, surcoincher.
//                  Rien à voir avec « je prends ou je passe ».
//   le contrat     un bandeau permanent : c'est l'information qui manque le
//                  plus quand on revient d'une seconde d'inattention.
//   pas de retourne rien à faire voler du talon vers la main du preneur.
//
// Ce qui est partagé vient de components/ et de lib/table.ts, et rien d'autre.

import './theme.css';
import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { useBox } from '../../lib/useBox';
import { AnimatePresence, motion } from 'motion/react';
import PlayingCard from '../../components/PlayingCard';
import CardFace from '../../components/CardFace';
import TableSeat from '../../components/TableSeat';
import ConsentButton from '../../components/ConsentButton';
import ReactionPicker from '../../components/ReactionPicker';
import SoundButton from '../../components/SoundButton';
import ExitPanel from '../../components/ExitPanel';
import RulesSheet from '../../components/RulesSheet';
import VoiceControls from '../../components/VoiceControls';
import MicIcon from '../../components/MicIcon';
import Confetti from '../../components/Confetti';
import { loadDeck } from '../../lib/cards';
import * as sfx from '../../lib/sfx';
import * as voice from '../../lib/voice';
import { useMedia } from '../../lib/media';
import { emit } from '../../socket';
import { pushToast, useApp } from '../../store';
import type { Card, GameEvent, Reaction } from '../../types';
import {
  ATOUT_LABEL, ATOUT_SYMBOL, CAPOT_VALUE, contractLabel,
  type Atout, type CoincheView,
} from './view';
import {
  Box, OPPONENT_SCALE, Placement, cardSize, dealOrder, deckCardSize, deckPoint,
  handCardSize, handPlacement, handVisibleHeight, isNarrowBoard, opponentPlacement,
  seatPoint, trickCardSize, trickPlacement, visualOf,
} from './geometry';
import { promptLayout } from '../../lib/prompt';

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

const RED: Atout[] = ['H', 'D'];

/**
 * Quand le pli part vers celui qui l'emporte, après sa levée : un peu plus de la
 * moitié de la pause d'observation, le temps de LIRE les quatre cartes, et le
 * reste au balayage. Même geste qu'à la belote.
 *
 * Le délai se prend sur la durée que le SERVEUR annonce, pas sur une constante.
 * Le tempo du serveur peut raccourcir la pause — c'est ce que font les scripts
 * de vérification — et un 850 ms écrit en dur laissait alors le pli disparaître
 * avant d'avoir bougé d'un pixel : l'animation n'existait qu'à vitesse normale.
 */
function gatherAt(phaseTotal: number | null): number {
  return Math.max(90, Math.min(850, (phaseTotal ?? 1500) * 0.55));
}

/** La donne s'est-elle terminée en notre faveur ? Pilote le son du récap. */
function wonDeal(game: CoincheView): boolean {
  const s = game.score;
  if (!s) return false;
  const myTeam = game.you?.team ?? 0;
  return s.awarded[myTeam] > s.awarded[1 - myTeam];
}

export default function CoincheBoard() {
  const game    = useApp((s) => s.game) as CoincheView;
  const events  = useApp((s) => s.gameEvents);
  const seq     = useApp((s) => s.gameSeq);
  const instant = useApp((s) => s.gameInstant);
  const inVoice  = useApp((s) => s.voice.joined);
  const micMuted = useApp((s) => s.voice.micMuted);
  const voiceRoster   = useApp((s) => s.voice.roster);
  const voiceSpeaking = useApp((s) => s.voice.speaking);

  const speakingSeats = useMemo(
    () => new Set(
      voiceRoster
        .filter((m) => !m.micMuted && voiceSpeaking.includes(m.voiceId))
        .map((m) => m.seat)
    ),
    [voiceRoster, voiceSpeaking],
  );

  const [tableRef, box]   = useBox<HTMLDivElement>();
  const [barRef, barBox]  = useBox<HTMLDivElement>();

  const [deckReady, setDeckReady] = useState(false);
  const [busy, setBusy]           = useState(false);
  const [menuOpen, setMenuOpen]   = useState(false);
  /** La porte de sortie, la même aux six tapis. */
  const [exitOpen, setExit] = useState(false);
  /** Les règles du jeu, lisibles sans quitter la table. */
  const [rulesOpen, setRules] = useState(false);
  const [peeking, setPeeking]     = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  /** Le pli glisse-t-il vers celui qui l'emporte ? Voir plus bas. */
  const [gathering, setGathering] = useState(false);
  const [reactions, setReactions] = useState<Record<number, Reaction>>({});
  const [bubbles, setBubbles]     = useState<Record<number, string>>({});
  const [now, setNow]             = useState(() => Date.now());
  /** Le contrat que le joueur est en train de composer, avant de le confirmer. */
  const [wanted, setWanted]       = useState<number | null>(null);

  const you    = game.you;
  const mySeat = you?.seat ?? null;
  const isPhone = useMedia('(max-width: 36rem)');

  // Le décalage d'horloge : le serveur envoie des échéances absolues, et un
  // appareil peut être à la minute près sans que ce soit la faute de personne.
  // L'horloge de l'appareil peut être fausse : on la corrige avec l'estampille
  // du serveur — mais l'écart doit être pris UNE fois, quand l'état arrive. Le
  // recalculer à chaque battement fait retomber `now + skew` sur `serverNow`,
  // qui ne bouge plus entre deux messages : le décompte reste figé puis saute.
  const skewRef = useRef(0);
  useEffect(() => { skewRef.current = game.serverNow - Date.now(); }, [game.serverNow]);
  const skew = skewRef.current;

  useEffect(() => { void loadDeck().then(() => setDeckReady(true)); }, []);

  // ── L'horloge ──────────────────────────────────────────────────────────────
  useEffect(() => {
    // Seul le tour se dessine en secondes : les autres échéances — la donne qui
    // tombe, le pli qu'on regarde — ne portent aucun compte à l'écran, et battre
    // pour elles ne ferait que redessiner le tapis pour rien.
    if (game.turnDeadline === null) return;
    const handle = window.setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(handle);
  }, [game.turnDeadline]);

  // ── Le son et les bulles, pilotés par le fil d'événements ─────────────────
  const timers = useRef<Set<number>>(new Set());
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);

  useEffect(() => {
    if (instant) return;
    for (const event of events as GameEvent[]) {
      const e = event as unknown as Record<string, unknown>;
      switch (e.t) {
        case 'cut':      sfx.cut(); break;
        // Huit cartes par joueur, au même décalage que l'animation.
        case 'dealt':    sfx.dealing(32, 0.045); break;
        case 'played':   sfx.played(); break;
        // Calé sur le balayage, qui laisse d'abord le temps de LIRE le pli.
        case 'trickEnd': {
          const wait = gatherAt(game.phaseTotal);
          const t = window.setTimeout(() => { sfx.gathered(); timers.current.delete(t); }, wait);
          timers.current.add(t);
          break;
        }
        case 'dealEnd':  sfx.dealEnd(wonDeal(game)); break;
        case 'matchEnd': sfx.matchEnd(game.winnerTeam === (game.you?.team ?? 0)); break;
        case 'bid': {
          sfx.bid(e.action === 'bid');
          const seat = e.seat as number;
          const text = e.action === 'pass'
            ? 'Je passe'
            : e.action === 'surcoinche'
              ? 'Surcoinche !'
              : contractLabel(e.value as number, e.atout as Atout);
          say(seat, text);
          break;
        }
        case 'coinche': sfx.bid(true); say(e.seat as number, 'Coinche !'); break;
        case 'belote':  sfx.belote(); say(e.seat as number, e.step === 1 ? 'Belote' : 'Rebelote !'); break;
        case 'react': {
          const seat = e.seat as number;
          const kind = e.kind as Reaction;
          setReactions((r) => ({ ...r, [seat]: kind }));
          const t = window.setTimeout(() => {
            setReactions((r) => { const next = { ...r }; delete next[seat]; return next; });
            timers.current.delete(t);
          }, 2600);
          timers.current.add(t);
          break;
        }
      }
    }
    function say(seat: number, text: string) {
      setBubbles((b) => ({ ...b, [seat]: text }));
      const t = window.setTimeout(() => {
        setBubbles((b) => { const next = { ...b }; delete next[seat]; return next; });
        timers.current.delete(t);
      }, 2400);
      timers.current.add(t);
    }
    // `seq` seul : deux lots d'événements identiques doivent quand même jouer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq, instant]);

  // ── Le ramassage du pli ────────────────────────────────────────────────────
  // Le serveur garde le pli fini à l'écran le temps qu'on le lise ; c'est
  // exactement cette fenêtre qui sert à faire glisser les quatre cartes vers
  // celui qui l'emporte. Sans elle, un pli disparaît sans dire à qui.
  useEffect(() => {
    if (game.phase !== 'trickEnd') { setGathering(false); return; }
    if (instant) { setGathering(true); return; }
    const handle = window.setTimeout(() => setGathering(true), gatherAt(game.phaseTotal));
    return () => clearTimeout(handle);
  }, [game.phase, game.trickNumber, game.phaseTotal, instant]);

  // Le contrat change : on remet le compositeur d'annonce à zéro, sinon il garde
  // un palier qui n'est plus annonçable.
  useEffect(() => { setWanted(null); }, [game.turnId]);

  // ── Actions ────────────────────────────────────────────────────────────────
  async function act(event: string, payload?: unknown): Promise<void> {
    setBusy(true);
    const ack = await emit(event, payload);
    setBusy(false);
    if (!ack.ok) pushToast(ack.error);
  }

  const bid = (action: string, value?: number, atout?: Atout) =>
    act('game:action', { turnId: game.turnId, action: { k: 'bid', action, value, atout } });

  const play = (cardId: string) =>
    act('game:action', { turnId: game.turnId, action: { k: 'play', cardId } });

  function togglePeek() {
    const next = !peeking;
    setPeeking(next);
    void emit('game:peek', { on: next });
  }

  // ── Disposition des cartes ────────────────────────────────────────────────
  // Le panneau d'enchère FLOTTE au-dessus du feutre, comme celui de la belote :
  // le tapis garde sa taille, et seule la géométrie apprend ce qui est masqué.
  const prompt = promptLayout(
    box,
    you ? handVisibleHeight(box, Math.max(1, you.hand.length)) : 0,
    barBox.height,
    game.phase === 'bidding',
  );
  const layout: Box = { ...box, inset: prompt.inset };

  const cards = useMemo<Rendered[]>(() => {
    if (box.width === 0) return [];
    const size      = cardSize(layout);
    const trickSize = trickCardSize(layout);
    const deckSize  = deckCardSize(layout);
    const list: Rendered[] = [];

    const dealing = game.phase === 'dealing' && !instant;
    const deck    = deckPoint(layout, visualOf(game.dealer, mySeat));
    const STAGGER = 0.045;
    const seatOrder = (seat: number) => ((seat - game.dealer - 1) % 4 + 4) % 4;
    const dealDelay = (seat: number, index: number) => dealOrder(seatOrder(seat), index) * STAGGER;

    // Les mains adverses, face cachée. Elles ne disent que « combien », jamais
    // « quoi » — c'est tout ce que le serveur en envoie.
    for (const player of game.players) {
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
          from: dealing ? deck : null,
          delay: dealing ? dealDelay(player.seat, i) : 0,
          width:  size.width  * OPPONENT_SCALE,
          height: size.height * OPPONENT_SCALE,
        });
      }
    }

    // Le talon, pendant la distribution seulement : la coinche n'a pas de
    // retourne à laisser posée dessus.
    if (game.phase === 'dealing') {
      for (let i = 0; i < 5; i++) {
        list.push({
          key: `deck-${i}`,
          card: null,
          placement: { x: deck.x, y: deck.y - i * 1.2, rotate: 0, scale: 1, z: 5 + i },
          faceUp: false,
          playable: false,
          muted: false,
          from: null,
          width: deckSize.width,
          height: deckSize.height,
        });
      }
    }

    // Le pli en cours — et, la levée finie, sa glissade vers le vainqueur : les
    // quatre cartes se rassemblent sur son siège en rapetissant, comme une main
    // qui les ramasse. C'est ce mouvement qui DIT qui a pris le pli.
    const winnerVisual = game.trick.winner !== undefined
      ? visualOf(game.trick.winner, mySeat)
      : null;

    game.trick.cards.forEach(({ seat, card }, order) => {
      const visual = visualOf(seat, mySeat);
      list.push({
        key: `card-${card.id}`,
        card,
        placement: gathering && winnerVisual !== null
          ? { ...seatPoint(layout, winnerVisual), rotate: 0, scale: 0.45, z: 60 + order }
          : trickPlacement(layout, visual, order),
        faceUp: true,
        playable: false,
        muted: false,
        from: null,
        width: trickSize.width,
        height: trickSize.height,
      });
    });

    // Notre main.
    if (you) {
      const handSize = handCardSize(layout, you.hand.length);
      const playable = new Set(you.legal);
      const myTurn = game.phase === 'playing' && game.turn === mySeat;
      you.hand.forEach((card, index) => {
        const ok = myTurn && playable.has(card.id);
        list.push({
          key: `card-${card.id}`,
          card,
          placement: handPlacement(layout, index, you.hand.length),
          faceUp: true,
          playable: ok,
          muted: myTurn && !ok,
          from: dealing ? deck : null,
          delay: dealing ? dealDelay(mySeat!, index) : 0,
          dealIn: dealing,
          width: handSize.width,
          height: handSize.height,
          onPlay: ok ? () => void play(card.id) : undefined,
        });
      });
    }

    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, layout.width, layout.height, layout.inset, mySeat, instant, you, gathering]);

  // ── Rendu ──────────────────────────────────────────────────────────────────
  const turnLeft = game.turnDeadline === null ? null
    : Math.max(0, Math.round((game.turnDeadline - (now + skew)) / 1000));
  const turnFrac = game.turnDeadline === null || !game.turnTotal ? null
    : Math.min(1, Math.max(0, 1 - (game.turnDeadline - (now + skew)) / game.turnTotal));
  const myTeam = you?.team ?? 0;
  const us   = game.scores[myTeam];
  const them = game.scores[1 - myTeam];

  return (
    <div className="game-screen game-coinche">
      <div className="felt" ref={tableRef}>
        {/* Le contrat, en permanence. */}
        {game.contract !== null && game.atout && (
          <div className="contract-badge">
            <strong>{game.contract === CAPOT_VALUE ? 'Capot' : game.contract}</strong>
            <span className={RED.includes(game.atout) ? 'red' : ''}>
              {ATOUT_SYMBOL[game.atout]}
            </span>
            {game.multiplier > 1 && (
              <span className="mult">{game.multiplier === 2 ? 'coinché' : 'surcoinché'}</span>
            )}
          </div>
        )}

        <div className="score">
          <div className="score-row">
            <span className="score-side"><em>Nous</em><strong>{us}</strong></span>
            <span className="score-side"><em>Eux</em><strong>{them}</strong></span>
          </div>
          {game.atout && (
            <span className={`score-trump ${RED.includes(game.atout) ? 'red' : ''}`}>
              {ATOUT_SYMBOL[game.atout]}
            </span>
          )}
        </div>

        {/* Les sièges. */}
        {game.players.map((player) => {
          if (!player) return null;
          const visual = visualOf(player.seat, mySeat);
          const point  = seatPoint(layout, visual);
          const isTurn = (game.phase === 'bidding' || game.phase === 'playing')
            && game.turn === player.seat;
          return (
            <TableSeat
              key={player.seat}
              player={player}
              visual={visual}
              x={point.x}
              y={point.y}
              isTurn={isTurn}
              isDealer={player.seat === game.dealer}
              isTaker={player.seat === game.taker}
              takerSuit={player.seat === game.taker && game.atout ? ATOUT_SYMBOL[game.atout] : null}
              takerRed={game.atout ? RED.includes(game.atout) : false}
              bubble={bubbles[player.seat] ?? null}
              progress={isTurn ? turnFrac : null}
              seconds={isTurn ? turnLeft : null}
              peeking={game.peekingSeat === player.seat}
              speaking={speakingSeats.has(player.seat)}
              reaction={reactions[player.seat] ?? null}
              onReact={player.seat === mySeat ? () => setPickerOpen(true) : undefined}
              longPress={isPhone}
            />
          );
        })}

        {/* Les cartes. Une seule AnimatePresence : l'identité de la clé porte
            tout le mouvement, exactement comme sur le tapis de la belote. */}
        {/* Les cartes n'apparaissent qu'une fois le paquet injecté dans le
            document — mais le TAPIS, lui, est monté dès le premier rendu :
            c'est lui qui porte la mesure dont toute la géométrie dépend. */}
        <AnimatePresence>
          {deckReady && cards.map((c) => (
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

        {/* Le dernier pli, à la demande. */}
        {game.lastTrick && game.phase !== 'scored' && (
          <button
            className={`pli ${peeking ? 'on' : ''}`}
            onClick={togglePeek}
            aria-label="Dernier pli"
          >
            <span className="pli-label">Dernier pli</span>
            <span className="pli-stack" aria-hidden="true">
              {game.lastTrick.cards.map(({ seat, card }) => (
                <span key={card.id} className={`pli-mini ${game.lastTrick!.winner === seat ? 'won' : ''}`}>
                  <CardFace card={card.id} />
                </span>
              ))}
            </span>
          </button>
        )}

        {peeking && game.lastTrick && (
          <motion.div
            className="peek-panel"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            onClick={togglePeek}
          >
            <p className="peek-title">Dernier pli</p>
            <div className="peek-cards">
              {game.lastTrick.cards.map(({ seat, card }, order) => (
                <motion.div
                  key={card.id}
                  className={`peek-slot ${game.lastTrick!.winner === seat ? 'won' : ''}`}
                  initial={{ opacity: 0, y: 10, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ delay: 0.06 * order, type: 'spring', stiffness: 340, damping: 26 }}
                >
                  <span className="peek-card"><CardFace card={card.id} /></span>
                  <small>{game.players[seat]?.name}{order === 0 ? ' · entame' : ''}</small>
                </motion.div>
              ))}
            </div>
          </motion.div>
        )}

        {/* Les boutons flottants. */}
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
        <button className="side-btn" onClick={() => setMenuOpen(true)} aria-label="Menu">☰</button>

        {pickerOpen && (
          <ReactionPicker
            onPick={(kind) => { setPickerOpen(false); void emit('game:react', { kind }); }}
            onClose={() => setPickerOpen(false)}
          />
        )}

        <AnimatePresence>
          {menuOpen && (
            <>
              {/* Cliquer à côté referme : une croix seule est une pauvre
                  affordance sur une table qu'on essaie de suivre. */}
              <motion.div
                className="scrim"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                onClick={() => setMenuOpen(false)}
              />
              <SideMenu
                game={game}
                onClose={() => setMenuOpen(false)}
                onExit={() => { setMenuOpen(false); setExit(true); }}
                onRules={() => { setMenuOpen(false); setRules(true); }}
              />
            </>
          )}
        </AnimatePresence>

        {/* La porte de sortie. Rendue ici, dans le tapis : `.exit-modal` est en
            position absolue et le feutre est le seul ancêtre positionné. */}
        <AnimatePresence>
          {exitOpen && <ExitPanel onClose={() => setExit(false)} />}

        {rulesOpen && (
          <RulesSheet gameId="coinche" label="Coinche" onClose={() => setRules(false)} />
        )}
        </AnimatePresence>
        {/* Le récap et la fin de partie vivent DANS le tapis : `.scrim` est en
            position absolue et .felt est le seul ancêtre positionné. Rendus au
            niveau au-dessus, ils ne couvraient rien et leur feuille se posait
            dans le coin haut-gauche. */}
        {game.phase === 'scored' && game.score && !game.finished && (
          <Recap
            game={game}
            busy={busy}
            onContinue={() => void act('game:continue', {})}
          />
        )}

        {game.finished && (
          <MatchEnd
            game={game}
            busy={busy}
            onRematch={() => void act('game:rematch', {})}
            onLobby={() => void act('room:viewLobby', {})}
          />
        )}

        {/* ── Les enchères ───────────────────────────────────────────────── */}
        {game.phase === 'bidding' && (
          <BiddingBar
            ref={barRef}
            game={game}
            wanted={wanted}
            setWanted={setWanted}
            busy={busy}
            onBid={bid}
            narrow={isNarrowBoard(layout)}
            lift={prompt.lift}
            corner={prompt.corner}
          />
        )}
      </div>

    </div>
  );
}

// ── Les enchères ─────────────────────────────────────────────────────────────

interface BiddingProps {
  game:   CoincheView;
  wanted: number | null;
  setWanted: (v: number | null) => void;
  busy:   boolean;
  narrow: boolean;
  /** À quelle hauteur du bas se poser, et faut-il se ranger dans un coin. */
  lift:   number;
  corner: boolean;
  onBid:  (action: string, value?: number, atout?: Atout) => void;
}

/**
 * Deux temps plutôt qu'une grille de soixante boutons : on choisit d'abord un
 * palier, puis un contrat. Sur téléphone, une grille 9 × 6 serait inutilisable,
 * et même sur grand écran elle ne dirait pas ce qu'on est en train de faire.
 */
const BiddingBar = forwardRef<HTMLDivElement, BiddingProps>(function BiddingBar(
  { game, wanted, setWanted, busy, onBid, narrow, lift, corner }, ref,
) {
  const frame = `bid bid-bar ${corner ? 'corner' : ''}`;
  const style = { ['--bid-lift' as string]: `${lift}px` };
  const you = game.you;
  const myTurn = you !== null && game.turn === you.seat;

  if (!you || !myTurn) {
    const who = game.players[game.turn]?.name ?? '…';
    return (
      <div className={`${frame} waiting`} style={style} ref={ref}>
        <p className="hint">
          {game.awaitingSurcoinche
            ? `${who} peut surcoincher…`
            : `${who} annonce…`}
        </p>
      </div>
    );
  }

  // Coinché : le preneur n'a que deux mots à dire.
  if (game.awaitingSurcoinche) {
    return (
      <div className={frame} style={style} ref={ref}>
        <p className="bid-title">Ton contrat est coinché.</p>
        <div className="bid-actions">
          <button className="btn primary" disabled={busy} onClick={() => onBid('surcoinche')}>
            Surcoincher
          </button>
          <button className="btn ghost" disabled={busy} onClick={() => onBid('pass')}>
            Laisser
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={frame} style={style} ref={ref}>
      {wanted === null ? (
        <>
          <p className="bid-title">
            {game.contract === null
              ? 'À toi d’annoncer.'
              : `Il faut faire mieux que ${game.contract === CAPOT_VALUE ? 'capot' : game.contract}.`}
          </p>
          <div className={`bid-values ${narrow ? 'narrow' : ''}`}>
            {you.bidValues.map((v) => (
              <button
                key={v}
                className="choice compact"
                disabled={busy}
                onClick={() => setWanted(v)}
              >
                {v === CAPOT_VALUE ? 'Capot' : v}
              </button>
            ))}
          </div>
          <div className="bid-actions">
            <button className="btn ghost" disabled={busy} onClick={() => onBid('pass')}>
              Je passe
            </button>
            {you.canCoinche && (
              <button className="btn danger" disabled={busy} onClick={() => onBid('coinche')}>
                Coincher
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="bid-title">
            {wanted === CAPOT_VALUE ? 'Capot' : wanted} — sur quoi ?
          </p>
          <div className="bid-atouts">
            {you.atouts.map((a) => (
              <button
                key={a}
                className={`choice atout ${RED.includes(a) ? 'red' : ''}`}
                disabled={busy}
                onClick={() => onBid('bid', wanted, a)}
                title={ATOUT_LABEL[a]}
              >
                {ATOUT_SYMBOL[a]}
              </button>
            ))}
          </div>
          <div className="bid-actions">
            <button className="btn ghost" disabled={busy} onClick={() => setWanted(null)}>
              Retour
            </button>
          </div>
        </>
      )}
    </div>
  );
});

// ── Récap de donne ───────────────────────────────────────────────────────────

function Recap({ game, busy, onContinue }: {
  game: CoincheView; busy: boolean; onContinue: () => void;
}) {
  const s = game.score!;
  const myTeam = game.you?.team ?? 0;
  const made = s.outcome === 'made';
  const takerWasUs = s.takerTeam === myTeam;

  return (
    <div className="verdict">
      <motion.div
        className="sheet recap"
        initial={{ opacity: 0, y: 20, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
      >
        <h2 className={made ? 'ok' : 'ko'}>
          {made
            ? (takerWasUs ? 'Contrat rempli' : 'Ils ont fait leur contrat')
            : (takerWasUs ? 'Chuté' : 'Ils chutent')}
        </h2>
        <p className="sheet-sub">
          {contractLabel(s.contract, s.atout)}
          {s.multiplier > 1 && (s.multiplier === 2 ? ' · coinché' : ' · surcoinché')}
          {s.capot && ' · capot'}
        </p>

        <dl className="side-facts">
          <dt>Points du preneur</dt><dd>{s.takerTotal}</dd>
          <dt>Points de la défense</dt><dd>{s.defTotal}</dd>
          {(s.belote[0] > 0 || s.belote[1] > 0) && (
            <>
              <dt>Belote</dt>
              <dd>{s.belote[myTeam] > 0 ? 'pour nous' : 'pour eux'}</dd>
            </>
          )}
          <dt>Marqué</dt>
          <dd><strong>{s.awarded[myTeam]}</strong> — {s.awarded[1 - myTeam]}</dd>
        </dl>

        <ConsentButton
          seats={game.players}
          yourSeat={game.you?.seat ?? null}
          readySeats={game.readySeats}
          label="Donne suivante"
          disabled={busy}
          onPress={onContinue}
        />
      </motion.div>
    </div>
  );
}

// ── Fin de partie ────────────────────────────────────────────────────────────

function MatchEnd({ game, busy, onRematch, onLobby }: {
  game: CoincheView; busy: boolean; onRematch: () => void; onLobby: () => void;
}) {
  const myTeam = game.you?.team ?? 0;
  const won = game.winnerTeam === myTeam;

  return (
    <div className="verdict">
      {won && <Confetti />}
      <motion.div
        className="sheet recap"
        initial={{ opacity: 0, y: 20, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
      >
        <h2 className={won ? 'ok' : 'ko'}>{won ? 'Gagné !' : 'Perdu'}</h2>
        <p className="sheet-sub">
          <strong>{game.scores[myTeam]}</strong> — {game.scores[1 - myTeam]}
        </p>
        <ConsentButton
          seats={game.players}
          yourSeat={game.you?.seat ?? null}
          readySeats={game.readySeats}
          label="Revanche"
          disabled={busy}
          onPress={onRematch}
        />

        {/* L'autre porte, et elle ne bouge personne d'autre que celui qui la
            pousse : la partie reste finie, ce tableau reste affiché pour qui le
            lit encore, et le salon porte exactement le même bouton de revanche.
            Sans elle, on restait enfermé devant le score avec la revanche pour
            seule issue. */}
        <button className="btn wide" disabled={busy} onClick={onLobby}>
          ↩ Revenir au salon
        </button>
      </motion.div>
    </div>
  );
}

// ── Le panneau latéral ───────────────────────────────────────────────────────

function SideMenu(
  { game, onClose, onExit, onRules }: { game: CoincheView; onClose: () => void; onExit: () => void; onRules: () => void },
) {
  const myTeam = game.you?.team ?? 0;
  const [historyOpen, setHistoryOpen] = useState(false);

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

      <VoiceControls />

      <dl className="side-facts">
        <dt>Objectif</dt><dd>{game.target} pts</dd>
        <dt>Donne</dt><dd>n° {game.dealNumber + 1}</dd>
        <dt>Score</dt>
        <dd>{game.scores[myTeam]} — {game.scores[1 - myTeam]}</dd>
        {game.contract !== null && game.atout && (
          <>
            <dt>Contrat</dt>
            <dd>
              {contractLabel(game.contract, game.atout)}
              {game.multiplier > 1 && (game.multiplier === 2 ? ' · coinché' : ' · surcoinché')}
            </dd>
            <dt>Preneur</dt>
            <dd>{game.taker !== null ? game.players[game.taker]?.name : '—'}</dd>
          </>
        )}
      </dl>

      {game.history.length > 0 && (
        <section className="side-deals">
          <button
            className="side-voice-head"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((v) => !v)}
          >
            Donnes jouées ({game.history.length})
            <span className="chevron">{historyOpen ? '▾' : '▸'}</span>
          </button>
          {historyOpen && game.history.map((record) => (
            <div className="deal-head" key={record.deal}>
              <span className="deal-n">{record.deal + 1}</span>
              <span className="deal-taker">{contractLabel(record.contract, record.atout)}</span>
              <span className={record.outcome === 'made' ? 'ok' : 'ko'}>
                {record.outcome === 'made' ? 'rempli' : 'chuté'}
              </span>
              <strong>{record.awarded[myTeam]} — {record.awarded[1 - myTeam]}</strong>
            </div>
          ))}
        </section>
      )}

      {/* Les règles, à la table. Elles ne se lisaient que depuis le salon :
          une fois la partie lancée, la question « est-ce que j’ai le droit
          de… » n’avait plus de réponse. */}
      <button className="btn ghost wide" onClick={onRules}>
        📖 Les règles
      </button>

      <button className="btn ghost wide" onClick={onExit}>
        Interrompre la partie…
      </button>
    </motion.aside>
  );
}
