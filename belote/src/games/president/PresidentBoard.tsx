// ── Le tapis du président ────────────────────────────────────────────────────
// Le premier tapis du salon qui ne soit pas un jeu de plis, et le premier à
// nombre de sièges variable — de trois à huit. Deux conséquences visibles :
//
//   les sièges     ne sont plus les quatre ancrages réglés à la main, mais une
//                  ellipse calculée (lib/table.ts, seatRing).
//   le milieu      n'est pas un pli mais une PILE : ce qui est posé s'accumule,
//                  et seule la combinaison du dessus est à battre.
//
// L'interaction est le vrai sujet de ce jeu. On ne pose pas une carte, on pose
// une combinaison — une, deux, trois ou quatre cartes de même hauteur — et le
// nombre est imposé par la table dès que quelqu'un a entamé.
//
// D'où le geste retenu : taper une carte sélectionne la plus PETITE combinaison
// légale qui la contient, et retaper la même hauteur passe à la suivante. En
// suivant une paire, une seule tape sélectionne les deux cartes qu'il faut ;
// en entamant, on tape une fois pour une carte, deux fois pour la paire.
//
// Le client ne calcule rien : le serveur envoie toutes les combinaisons légales
// et ce fichier ne fait que comparer des ensembles.

import './theme.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import PlayingCard from '../../components/PlayingCard';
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
import { useBox } from '../../lib/useBox';
import * as sfx from '../../lib/sfx';
import * as voice from '../../lib/voice';
import { useMedia } from '../../lib/media';
import { emit } from '../../socket';
import { pushToast, useApp } from '../../store';
import type { Card, GameEvent, Reaction } from '../../types';
import { ROLE_SHORT, type PresidentView } from './view';
import {
  Box, OPPONENT_SCALE, Placement, cardSize, handCardSize, handPlacement, handVisibleHeight,
  opponentPlacement,
  pileCardSize, pilePlacement, seatPoint, visualOfN,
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

/** Ce que la table portait juste avant d'être balayée, et vers qui. */
interface Sweep {
  plays: PresidentView['pile'];
  to:    number;
}

/**
 * Combien de temps la pile reste en vol vers celui qui l'emporte. Le président
 * n'a pas de phase d'observation — le serveur vide la table dans le même souffle
 * que le coup qui la ferme — donc cette pause n'existe que sur le tapis.
 */
const SWEEP_MS = 700;

export default function PresidentBoard() {
  const game    = useApp((s) => s.game) as PresidentView;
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
        .map((m) => m.seat),
    ),
    [voiceRoster, voiceSpeaking],
  );

  const [tableRef, box]  = useBox<HTMLDivElement>();
  const [barRef, barBox] = useBox<HTMLDivElement>();

  const [deckReady, setDeckReady] = useState(false);
  const [busy, setBusy]     = useState(false);
  const [menuOpen, setMenu] = useState(false);
  /** La porte de sortie, la même aux six tapis. */
  const [exitOpen, setExit] = useState(false);
  /** Les règles du jeu, lisibles sans quitter la table. */
  const [rulesOpen, setRules] = useState(false);
  const [pickerOpen, setPicker] = useState(false);
  const [reactions, setReactions] = useState<Record<number, Reaction>>({});
  const [bubbles, setBubbles] = useState<Record<number, string>>({});
  const [now, setNow] = useState(() => Date.now());
  /** Les cartes que le joueur s'apprête à poser. */
  const [picked, setPicked] = useState<string[]>([]);

  const you    = game.you;
  const mySeat = you?.seat ?? null;
  const count  = game.seatCount;
  const isPhone = useMedia('(max-width: 36rem)');
  // L'horloge de l'appareil peut être fausse : on la corrige avec l'estampille
  // du serveur — mais l'écart doit être pris UNE fois, quand l'état arrive. Le
  // recalculer à chaque battement fait retomber `now + skew` sur `serverNow`,
  // qui ne bouge plus entre deux messages : le décompte reste figé puis saute.
  const skewRef = useRef(0);
  useEffect(() => { skewRef.current = game.serverNow - Date.now(); }, [game.serverNow]);
  const skew = skewRef.current;

  useEffect(() => { void loadDeck('belote', 'pips').then(() => setDeckReady(true)); }, []);

  useEffect(() => {
    // Seul le tour se dessine en secondes : les autres échéances — la donne qui
    // tombe, le pli qu'on regarde — ne portent aucun compte à l'écran, et battre
    // pour elles ne ferait que redessiner le tapis pour rien.
    if (game.turnDeadline === null) return;
    const handle = window.setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(handle);
  }, [game.turnDeadline]);

  // Une combinaison posée ou un tour qui change invalide la sélection.
  useEffect(() => { setPicked([]); }, [game.turnId]);

  // ── Le balayage de la table ────────────────────────────────────────────────
  // Tout le monde a passé : le serveur vide la pile SUR-LE-CHAMP, sans pause à
  // regarder, et jusqu'ici les cartes s'évanouissaient sur place. On garde donc
  // ici la dernière pile vue, et l'événement la fait glisser vers celui qui
  // vient de fermer le tour — c'est lui qui la ramasse, et lui qui reprend.
  const lastPile = useRef<PresidentView['pile']>([]);
  useEffect(() => { if (game.pile.length > 0) lastPile.current = game.pile; }, [game.pile]);
  const [sweep, setSweep] = useState<Sweep | null>(null);
  // Une manche neuve rebat tout : une pile d'avant n'a plus de sens.
  useEffect(() => { lastPile.current = []; setSweep(null); }, [game.round]);

  // ── Le son et les bulles ───────────────────────────────────────────────────
  const timers = useRef<Set<number>>(new Set());
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);

  useEffect(() => {
    if (instant) return;
    const say = (seat: number, text: string) => {
      setBubbles((b) => ({ ...b, [seat]: text }));
      const t = window.setTimeout(() => {
        setBubbles((b) => { const n = { ...b }; delete n[seat]; return n; });
        timers.current.delete(t);
      }, 2400);
      timers.current.add(t);
    };

    for (const event of events as GameEvent[]) {
      const e = event as unknown as Record<string, unknown>;
      switch (e.t) {
        case 'dealt':    sfx.dealing(24, 0.03); break;
        case 'played':   sfx.played(); break;
        case 'passed':   sfx.bid(false); say(e.seat as number, 'Je passe'); break;
        // « Tu dames » ne se lisait bien que par celui qui venait de le faire :
        // la bulle est posée sur SON badge, et c'est toute la table qui la lit.
        case 'skipped':  say(e.seat as number, 'Dame ! Le suivant saute'); break;
        case 'pileCleared': {
          sfx.gathered();
          const plays = lastPile.current;
          // Le siège qui a posé en dernier : c'est lui qui a fermé le tour, même
          // s'il est sorti entre temps et que la main passe à son voisin.
          const to = plays[plays.length - 1]?.seat;
          if (plays.length > 0 && to !== undefined) {
            setSweep({ plays, to });
            const t = window.setTimeout(() => { setSweep(null); timers.current.delete(t); }, SWEEP_MS);
            timers.current.add(t);
          }
          break;
        }
        case 'exchange': sfx.cut(); break;
        case 'out':      sfx.belote(); say(e.seat as number, String(e.role ?? 'Sorti')); break;
        case 'roundEnd': sfx.dealEnd(bestPlace(game) === 0); break;
        case 'matchEnd': sfx.matchEnd(game.winner === mySeat); break;
        case 'react': {
          const seat = e.seat as number;
          setReactions((r) => ({ ...r, [seat]: e.kind as Reaction }));
          const t = window.setTimeout(() => {
            setReactions((r) => { const n = { ...r }; delete n[seat]; return n; });
            timers.current.delete(t);
          }, 2600);
          timers.current.add(t);
          break;
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq, instant]);

  // ── Actions ────────────────────────────────────────────────────────────────
  async function act(event: string, payload?: unknown): Promise<void> {
    setBusy(true);
    const ack = await emit(event, payload);
    setBusy(false);
    if (!ack.ok) pushToast(ack.error);
  }

  const send = (action: unknown) =>
    act('game:action', { turnId: game.turnId, action });

  /**
   * Taper une carte. On cherche la plus petite combinaison légale qui la
   * contient et qui n'est pas déjà celle sélectionnée ; retaper fait donc
   * grandir la combinaison, puis revient à la plus petite.
   */
  function tap(cardId: string) {
    if (!you) return;
    const withCard = you.legal
      .filter((combo) => combo.includes(cardId))
      .sort((a, b) => a.length - b.length);
    if (withCard.length === 0) return;

    const current = withCard.findIndex((c) => same(c, picked));
    const next = withCard[(current + 1) % withCard.length];
    setPicked(same(next, picked) && withCard.length === 1 ? [] : next);
    sfx.played();
  }

  const pickedIsLegal = you !== null && picked.length > 0
    && you.legal.some((c) => same(c, picked));

  // ── Disposition ────────────────────────────────────────────────────────────
  // Le panneau flotte au-dessus du feutre, comme celui de la belote : le tapis
  // garde sa taille, et seule la géométrie apprend ce qui est masqué.
  const prompt = promptLayout(
    box,
    you ? handVisibleHeight(box, Math.max(1, you.hand.length)) : 0,
    barBox.height,
    true,
  );
  const layout: Box = { ...box, inset: prompt.inset };

  const cards = useMemo<Rendered[]>(() => {
    if (box.width === 0) return [];
    const size = cardSize(layout);
    const pile = pileCardSize(layout);
    const list: Rendered[] = [];

    // Les mains adverses, face cachée.
    for (const player of game.players) {
      if (!player || player.seat === mySeat) continue;
      const visual = visualOfN(player.seat, mySeat, count);
      for (let i = 0; i < player.cardCount; i++) {
        list.push({
          key: `back-${player.seat}-${i}`,
          card: null,
          placement: opponentPlacement(layout, visual, count, i, player.cardCount),
          faceUp: false,
          playable: false,
          muted: false,
          from: null,
          width:  size.width  * OPPONENT_SCALE,
          height: size.height * OPPONENT_SCALE,
        });
      }
    }

    // La pile. Seules les dernières combinaisons sont montrées : au-delà, elles
    // ne disent plus rien et encombrent le milieu.
    const shown = game.pile.slice(-4);
    shown.forEach((play, i) => {
      const depth = shown.length - 1 - i;
      play.cards.forEach((card, j) => {
        list.push({
          key: `card-${card.id}`,
          card,
          placement: pilePlacement(layout, j, play.cards.length, depth),
          faceUp: true,
          playable: false,
          muted: depth > 0,
          from: null,
          width: pile.width,
          height: pile.height,
        });
      });
    });

    // La pile qu'on vient de balayer : les mêmes clés, donc les mêmes cartes,
    // qui glissent de leur place sur la table jusqu'au badge de celui qui a
    // fermé le tour, en rapetissant. Elles s'effacent en arrivant — au président
    // elles sortent du jeu, personne ne les rejouera.
    if (sweep) {
      const to = visualOfN(sweep.to, mySeat, count);
      const point = seatPoint(layout, to, count);
      for (const play of sweep.plays.slice(-4)) {
        for (const card of play.cards) {
          list.push({
            key: `card-${card.id}`,
            card,
            placement: { x: point.x, y: point.y, rotate: 0, scale: 0.42, z: 70 },
            faceUp: true,
            playable: false,
            muted: true,
            from: null,
            width: pile.width,
            height: pile.height,
          });
        }
      }
    }

    // Votre main.
    if (you) {
      const hand = handCardSize(layout, you.hand.length);
      const inAny = new Set(you.legal.flat());
      const chosen = new Set(picked);
      const myTurn = game.phase === 'playing' && game.turn === mySeat;

      you.hand.forEach((card, index) => {
        const usable = myTurn && inAny.has(card.id);
        const place = handPlacement(layout, index, you.hand.length);
        list.push({
          key: `card-${card.id}`,
          card,
          // Les cartes retenues montent hors de l'éventail : c'est la seule
          // façon de voir ce qu'on s'apprête à poser sans quitter sa main.
          placement: chosen.has(card.id)
            ? { ...place, y: place.y - hand.height * 0.22, z: place.z + 40 }
            : place,
          faceUp: true,
          playable: usable,
          muted: myTurn && !usable,
          from: null,
          width: hand.width,
          height: hand.height,
          onPlay: usable ? () => tap(card.id) : undefined,
        });
      });
    }

    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, layout.width, layout.height, layout.inset, mySeat, you, picked, count, sweep]);

  const turnLeft = game.turnDeadline === null ? null
    : Math.max(0, Math.round((game.turnDeadline - (now + skew)) / 1000));
  const turnFrac = game.turnDeadline === null || !game.turnTotal ? null
    : Math.min(1, Math.max(0, 1 - (game.turnDeadline - (now + skew)) / game.turnTotal));
  const myTurn = game.phase === 'playing' && game.turn === mySeat;
  const me = mySeat !== null ? game.players[mySeat] : null;

  return (
    <div className="game-screen game-president">
      <div className="felt" ref={tableRef}>
        <div className="score">
          <div className="score-row">
            <span className="score-side"><em>Toi</em><strong>{me?.score ?? 0}</strong></span>
            <span className="score-side"><em>Objectif</em><strong>{game.target}</strong></span>
          </div>
        </div>

        {game.players.map((player) => {
          if (!player) return null;
          const visual = visualOfN(player.seat, mySeat, count);
          const point  = seatPoint(layout, visual, count);
          const isTurn = game.phase === 'playing' && game.turn === player.seat;
          return (
            <div key={player.seat} className="ts-wrap">
              <TableSeat
                player={player}
                visual={(visual % 4) as 0 | 1 | 2 | 3}
                x={point.x}
                y={point.y}
                isTurn={isTurn}
                isDealer={false}
                isTaker={player.place === 0}
                takerSuit={null}
                takerRed={false}
                bubble={bubbles[player.seat] ?? null}
                progress={isTurn ? turnFrac : null}
                seconds={isTurn ? turnLeft : null}
                peeking={false}
                speaking={speakingSeats.has(player.seat)}
                reaction={reactions[player.seat] ?? null}
                onReact={player.seat === mySeat ? () => setPicker(true) : undefined}
                longPress={isPhone}
              />
              {(player.place !== null || player.role) && (
                <span
                  className={`ts-role ${player.place !== null ? 'out' : ''}`}
                  style={{ left: point.x, top: point.y - 6 }}
                >
                  {player.place !== null
                    ? `${player.place + 1}ᵉ`
                    : ROLE_SHORT[player.role!] ?? player.role}
                </span>
              )}
            </div>
          );
        })}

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
            <>
              <motion.div
                className="scrim"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                onClick={() => setMenu(false)}
              />
              <SideMenu
                game={game}
                onClose={() => setMenu(false)}
                onExit={() => { setMenu(false); setExit(true); }}
                onRules={() => { setMenu(false); setRules(true); }}
              />
            </>
          )}
        </AnimatePresence>

        {/* La porte de sortie. Rendue ici, dans le tapis : `.exit-modal` est en
            position absolue et le feutre est le seul ancêtre positionné. */}
        <AnimatePresence>
          {exitOpen && <ExitPanel onClose={() => setExit(false)} />}

        {rulesOpen && (
          <RulesSheet gameId="president" label="Président" onClose={() => setRules(false)} />
        )}
        </AnimatePresence>

        {game.phase === 'scored' && game.score && !game.finished && (
          <Recap game={game} busy={busy}
                 onContinue={() => void act('game:continue', {})} />
        )}

        {game.finished && (
          <MatchEnd
            game={game}
            busy={busy}
            onRematch={() => void act('game:rematch', {})}
            onLobby={() => void act('room:viewLobby', {})}
          />
        )}

        <div
          className={`bid play-bar ${prompt.corner ? 'corner' : ''}`}
          style={{ ['--bid-lift' as string]: `${prompt.lift}px` }}
          ref={barRef}
        >
          <p className="play-hint">{hintFor(game, myTurn, picked.length, pickedIsLegal)}</p>
          <button
            className="btn primary"
            disabled={busy || !myTurn || !pickedIsLegal}
            onClick={() => void send({ k: 'play', cardIds: picked })}
          >
            Poser<span className="play-count">{picked.length || '–'}</span>
          </button>
          <button
            className="btn ghost"
            disabled={busy || !myTurn || !you?.canPass}
            onClick={() => void send({ k: 'pass' })}
          >
            Je passe
          </button>
        </div>
      </div>

    </div>
  );
}

// ── Textes ───────────────────────────────────────────────────────────────────

function hintFor(
  game: PresidentView, myTurn: boolean, chosen: number, legal: boolean,
): string {
  if (game.phase === 'dealing')  return 'Distribution…';
  if (game.phase === 'exchange') return 'Le trou du cul paie son tribut au président…';
  if (game.phase === 'scored')   return 'Manche terminée.';
  if (!myTurn) return `${game.players[game.turn]?.name ?? '…'} joue…`;

  if (chosen === 0) {
    return game.count === null
      ? 'À toi d’entamer. Touche une carte, retouche pour en poser plusieurs.'
      : `À toi. Il faut ${game.count} carte${game.count > 1 ? 's' : ''} de même hauteur, plus fort.`;
  }
  return legal ? 'Prêt à poser.' : 'Cette combinaison ne passe pas.';
}

/** Notre place à la manche qui vient de finir, pour choisir le son du récap. */
function bestPlace(game: PresidentView): number {
  const seat = game.you?.seat;
  if (seat === undefined || !game.score) return 99;
  return game.score.order.indexOf(seat);
}

// ── Récap de manche ──────────────────────────────────────────────────────────

function Recap({ game, busy, onContinue }: {
  game: PresidentView; busy: boolean; onContinue: () => void;
}) {
  const score = game.score!;
  const mySeat = game.you?.seat ?? -1;
  const myPlace = score.order.indexOf(mySeat);

  return (
    <div className="verdict">
      <motion.div
        className="sheet recap"
        initial={{ opacity: 0, y: 20, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
      >
        <h2 className={myPlace === 0 ? 'ok' : myPlace === game.seatCount - 1 ? 'ko' : ''}>
          {myPlace === 0 ? 'Président !'
            : myPlace === game.seatCount - 1 ? 'Trou du cul…'
            : `${myPlace + 1}ᵉ`}
        </h2>
        <table className="standings">
          <tbody>
            {score.order.map((seat, place) => (
              <tr key={seat} className={seat === mySeat ? 'me' : ''}>
                <td className="place">{place + 1}</td>
                <td>{game.players[seat]?.name ?? '—'}</td>
                <td className="pts">+{score.awarded[seat]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ConsentButton
          seats={game.players}
          yourSeat={game.you?.seat ?? null}
          readySeats={game.readySeats}
          label="Manche suivante"
          disabled={busy}
          onPress={onContinue}
        />
      </motion.div>
    </div>
  );
}

function MatchEnd({ game, busy, onRematch, onLobby }: {
  game: PresidentView; busy: boolean; onRematch: () => void; onLobby: () => void;
}) {
  const won = game.winner === game.you?.seat;
  const standings = game.players
    .flatMap((p) => (p ? [p] : []))
    .sort((a, b) => b.score - a.score);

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
          {game.winner !== null ? game.players[game.winner]?.name : '—'} l’emporte
        </p>
        <table className="standings">
          <tbody>
            {standings.map((p, i) => (
              <tr key={p.seat} className={p.isYou ? 'me' : ''}>
                <td className="place">{i + 1}</td>
                <td>{p.name}</td>
                <td className="pts">{p.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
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

// ── Panneau latéral ──────────────────────────────────────────────────────────

function SideMenu(
  { game, onClose, onExit, onRules }: { game: PresidentView; onClose: () => void; onExit: () => void; onRules: () => void },
) {
  const standings = game.players
    .flatMap((p) => (p ? [p] : []))
    .sort((a, b) => b.score - a.score);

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
        <dt>Manche</dt><dd>n° {game.round + 1}</dd>
        <dt>À table</dt><dd>{game.seatCount} joueurs</dd>
      </dl>

      <table className="standings">
        <tbody>
          {standings.map((p, i) => (
            <tr key={p.seat} className={p.isYou ? 'me' : ''}>
              <td className="place">{i + 1}</td>
              <td>{p.name}</td>
              <td className="pts">{p.score}</td>
            </tr>
          ))}
        </tbody>
      </table>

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

/** Deux ensembles d'identifiants, comparés sans se soucier de l'ordre. */
function same(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(b);
  return a.every((id) => set.has(id));
}
