// ── Le tapis du tarot ────────────────────────────────────────────────────────
// Le plus chargé des six, et pour une raison simple : la main. Vingt-quatre
// cartes à trois joueurs, dix-huit à quatre, quinze à cinq. Tout le reste de la
// mise en page s'organise autour d'elle.
//
// Trois moments demandent au joueur autre chose que « pose une carte », et
// chacun a sa barre plutôt qu'une modale : ANNONCER, APPELER un roi, ÉCARTER.
// Une modale par-dessus le tapis cacherait la main — or on annonce EN REGARDANT
// sa main, on appelle en comptant ses couleurs, et on écarte carte par carte.
//
// L'écart se fait donc DANS la main : on touche les cartes, elles se soulèvent,
// et un bouton confirme. C'est le geste qu'on fait avec un vrai jeu.

import './theme.css';
import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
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
import { useBox } from '../../lib/useBox';
import * as sfx from '../../lib/sfx';
import * as voice from '../../lib/voice';
import { useMedia } from '../../lib/media';
import { emit } from '../../socket';
import { pushToast, useApp } from '../../store';
import type { GameEvent, Reaction } from '../../types';
import {
  CONTRACT_HINT, CONTRACT_LABEL, Contract, TarotView, cardLabel, points, signed,
} from './view';
import {
  Box, Placement, avatarSize, backCardSize, backPoint, chienCardSize, chienPlacement, countPoint,
  handLayout, handPlacement, handTop, seatAnchor, seatPoint, tableCentre, trickCardSize,
  trickPlacement, visualOfN,
} from './geometry';
import { promptLayout } from '../../lib/prompt';

interface Rendered {
  key:       string;
  card:      string | null;
  placement: Placement;
  width:     number;
  height:    number;
  faceUp:    boolean;
  playable:  boolean;
  muted:     boolean;
  extra:     string;
  onPlay?:   () => void;
}

/**
 * Quand le pli part vers celui qui l'emporte, après sa levée : un peu plus de la
 * moitié de la pause d'observation, le temps de LIRE les cartes, et le reste au
 * balayage.
 *
 * Le délai se prend sur la durée que le SERVEUR annonce, pas sur une constante :
 * son tempo peut raccourcir la pause, et un délai écrit en dur laissait alors le
 * pli disparaître avant d'avoir bougé.
 */
function gatherAt(phaseTotal: number | null): number {
  return Math.max(90, Math.min(700, (phaseTotal ?? 1300) * 0.55));
}

export default function TarotBoard() {
  const game    = useApp((s) => s.game) as TarotView;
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

  const [tableRef, box] = useBox<HTMLDivElement>();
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
  /** Les cartes choisies pour l'écart. Vidées à chaque changement de tour. */
  const [picked, setPicked] = useState<string[]>([]);
  /** Le pli glisse-t-il vers celui qui l'emporte ? Voir plus bas. */
  const [gathering, setGathering] = useState(false);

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

  useEffect(() => { void loadDeck('tarot').then(() => setDeckReady(true)); }, []);

  useEffect(() => {
    // Seul le tour se dessine en secondes : les autres échéances — la donne qui
    // tombe, le pli qu'on regarde — ne portent aucun compte à l'écran, et battre
    // pour elles ne ferait que redessiner le tapis pour rien.
    if (game.turnDeadline === null) return;
    const handle = window.setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(handle);
  }, [game.turnDeadline]);

  useEffect(() => { setPicked([]); }, [game.turnId, game.phase]);

  // ── Le ramassage du pli ────────────────────────────────────────────────────
  // Le serveur garde le pli fini à l'écran le temps qu'on le lise ; c'est cette
  // fenêtre-là qui sert à le faire glisser vers celui qui l'emporte. Sans elle,
  // le pli disparaît sans jamais dire à qui — et à cinq joueurs, savoir qui
  // ramasse est la moitié de l'information de la donne.
  useEffect(() => {
    if (game.phase !== 'trickEnd') { setGathering(false); return; }
    if (instant) { setGathering(true); return; }
    const handle = window.setTimeout(() => setGathering(true), gatherAt(game.phaseTotal));
    return () => clearTimeout(handle);
  }, [game.phase, game.trickCount, game.phaseTotal, instant]);

  const timers = useRef<Set<number>>(new Set());
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);

  useEffect(() => {
    if (instant) return;
    const say = (seat: number, text: string) => {
      setBubbles((b) => ({ ...b, [seat]: text }));
      const t = window.setTimeout(() => {
        setBubbles((b) => { const n = { ...b }; delete n[seat]; return n; });
        timers.current.delete(t);
      }, 2600);
      timers.current.add(t);
    };

    for (const event of events as GameEvent[]) {
      const e = event as unknown as Record<string, unknown>;
      switch (e.t) {
        case 'dealt':   sfx.dealing(count * 3, 0.05); break;
        case 'played':  sfx.played(); break;
        case 'chien':   sfx.cut(); break;
        case 'ecart':   sfx.cut(); break;
        // Calé sur le balayage, qui laisse d'abord le temps de LIRE le pli.
        case 'trickEnd': {
          const wait = gatherAt(game.phaseTotal);
          const t = window.setTimeout(() => { sfx.gathered(); timers.current.delete(t); }, wait);
          timers.current.add(t);
          break;
        }
        case 'dealEnd': sfx.dealEnd(false); break;
        case 'matchEnd': sfx.matchEnd(game.winner === mySeat); break;
        case 'bid': {
          const seat = e.seat as number;
          sfx.bid(e.bid !== 'pass');
          say(seat, e.bid === 'pass' ? 'Je passe' : CONTRACT_LABEL[e.bid as Contract]);
          break;
        }
        case 'called':  say(e.seat as number, `J’appelle ${cardLabel(e.cardId as string)}`); break;
        case 'alone':   say(e.seat as number, 'Je joue seul'); break;
        case 'partner': say(e.seat as number, 'Avec le preneur !'); break;
        case 'allPassed': sfx.cut(); break;
        case 'petitAuBout': say(e.winner as number, 'Petit au bout !'); break;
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

  async function act(event: string, payload?: unknown): Promise<void> {
    setBusy(true);
    const ack = await emit(event, payload);
    setBusy(false);
    if (!ack.ok) pushToast(ack.error);
  }
  const send = (action: unknown) => act('game:action', { turnId: game.turnId, action });

  const myTurn = you !== null && game.turn === mySeat;
  const ecart  = you?.ecart ?? null;
  const canDiscard = useMemo(
    () => new Set(ecart ? [...ecart.free, ...ecart.trumps] : []),
    [ecart],
  );

  function toggle(id: string): void {
    if (!ecart) return;
    setPicked((list) => list.includes(id)
      ? list.filter((x) => x !== id)
      : list.length < ecart.count ? [...list, id] : list);
  }

  // Le panneau flotte au-dessus de la main : le tapis garde sa taille, et seule
  // la table remonte de ce qu'il masque. La MAIN, elle, reste sur la hauteur
  // réelle — elle est sous le panneau, pas derrière.
  const prompt = promptLayout(box, box.height - handTop(box), barBox.height, true);
  const layout: Box = { ...box, inset: prompt.inset };

  const cards = useMemo<Rendered[]>(() => {
    if (box.width === 0 || !you) return [];
    const list: Rendered[] = [];
    const trickSize = trickCardSize(layout);
    const chienSize = chienCardSize(layout);
    const backSize  = backCardSize(layout);
    const hand = handLayout(box, you.hand.length);
    const legal = new Set(you.legal);

    // Un dos par adversaire, sous son badge : le dos de Fabelote, pas celui du
    // paquet amont. Un seul, avec le compte à côté du visage — une main de
    // vingt-quatre dos ne dirait rien de plus et couvrirait le tapis.
    for (const player of game.players) {
      if (!player || player.seat === mySeat || player.cardCount === 0) continue;
      const visual = visualOfN(player.seat, mySeat, count);
      const point = backPoint(layout, visual, count);
      list.push({
        key: `back-${player.seat}`,
        card: null,
        placement: { x: point.x, y: point.y, rotate: 0, scale: 1, z: 20 },
        width: backSize.width, height: backSize.height,
        faceUp: false, playable: false, muted: false, extra: '',
      });
    }

    // Le chien, le temps qu'on le lise.
    if (game.phase === 'chien') {
      game.chien.forEach((id, i) => {
        list.push({
          key: `card-${id}`,
          card: id,
          placement: chienPlacement(layout, i, game.chien.length),
          width: chienSize.width, height: chienSize.height,
          faceUp: true, playable: false, muted: false, extra: '',
        });
      });
    }

    // Le pli — et, une fois la levée finie, sa glissade vers le vainqueur : les
    // cartes se rassemblent sur son badge en rapetissant, comme une main qui les
    // ramasse. C'est ce mouvement qui DIT qui a pris le pli.
    // L'excuse, elle, RENTRE CHEZ ELLE : son propriétaire la reprend et doit une
    // carte basse. Au dernier pli seulement elle part avec le reste. La faire
    // glisser vers son joueur est la façon la plus courte de montrer la règle.
    const lastTrick = game.players.every((p) => p === null || p.cardCount === 0);
    const sweptTo = (seat: number, id: string): number | null => {
      if (game.trickWinner === null) return null;
      return id === 'EX' && !lastTrick ? seat : game.trickWinner;
    };

    for (const { seat, id } of game.trick) {
      const home = gathering ? sweptTo(seat, id) : null;
      list.push({
        key: `card-${id}`,
        card: id,
        placement: home !== null
          ? { ...seatPoint(layout, visualOfN(home, mySeat, count), count), rotate: 0, scale: 0.45, z: 60 }
          : trickPlacement(layout, visualOfN(seat, mySeat, count), count),
        width: trickSize.width, height: trickSize.height,
        // `trick` nomme ce que la carte EST, et sert au vérificateur de tapis à
        // reconnaître un pli en cours sans deviner d'après des coordonnées.
        faceUp: true, playable: false, muted: false, extra: 'trick',
      });
    }

    // Votre main.
    you.hand.forEach((id, i) => {
      const inEcart = ecart !== null;
      const selectable = inEcart ? canDiscard.has(id) : legal.has(id) && myTurn;
      list.push({
        key: `card-${id}`,
        card: id,
        placement: handPlacement(box, i, you.hand.length),
        width: hand.width, height: hand.height,
        faceUp: true,
        playable: selectable && !busy,
        muted: inEcart && !canDiscard.has(id),
        extra: picked.includes(id) ? 'picked' : inEcart && !canDiscard.has(id) ? 'barred' : '',
        onPlay: inEcart ? () => toggle(id) : () => void send({ k: 'play', cardId: id }),
      });
    });

    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, layout.width, layout.height, layout.inset, mySeat, you, count, picked, busy,
      myTurn, ecart, canDiscard, gathering]);

  const turnLeft = game.turnDeadline === null ? null
    : Math.max(0, Math.round((game.turnDeadline - (now + skew)) / 1000));
  const turnFrac = game.turnDeadline === null || !game.turnTotal ? null
    : Math.min(1, Math.max(0, 1 - (game.turnDeadline - (now + skew)) / game.turnTotal));
  const centre = tableCentre(layout);
  const chienTop = centre.y - trickCardSize(layout).height * 0.72 - chienCardSize(layout).height - 12;

  return (
    <div className="game-screen game-tarot">
      <div
        className="felt"
        ref={tableRef}
        style={{ ['--seat-avatar' as string]: `${Math.round(avatarSize(box, count))}px` }}
      >
        <div className="score">
          <div className="score-row">
            <span className="score-side"><em>Donne</em><strong>{game.played + 1}/{game.deals}</strong></span>
            <span className="score-side"><em>Vous</em><strong>{game.scores[mySeat ?? 0] ?? 0}</strong></span>
          </div>
        </div>

        {game.contract && game.taker !== null && (
          <div className="contract-badge">
            <strong>{CONTRACT_LABEL[game.contract]}</strong>
            <em>{game.players[game.taker]?.name}</em>
            {game.calledLabel && <em>· {game.calledLabel}</em>}
          </div>
        )}

        {game.phase === 'chien' && box.width > 0 && (
          <span className="chien-label" style={{ top: chienTop }}>Le chien</span>
        )}

        {game.players.map((player) => {
          if (!player) return null;
          const visual = visualOfN(player.seat, mySeat, count);
          const anchor = seatAnchor(layout, visual, count);
          const tag    = countPoint(layout, visual, count);
          const isTurn = game.turn === player.seat
            && ['bidding', 'calling', 'ecart', 'playing'].includes(game.phase);

          return (
            <div key={player.seat}>
              <TableSeat
                player={player}
                // Ancrage par le haut pour tous : l'arc du tarot n'a pas quatre
                // côtés, et TableSeat n'en connaît que quatre.
                visual={2}
                x={anchor.x}
                y={anchor.y}
                isTurn={isTurn}
                isDealer={player.isDealer}
                isTaker={player.isTaker}
                takerSuit={null}
                takerRed={false}
                bubble={bubbles[player.seat] ?? null}
                progress={isTurn ? turnFrac : null}
                seconds={isTurn ? turnLeft : null}
                peeking={game.peekingSeat === player.seat}
                speaking={speakingSeats.has(player.seat)}
                reaction={reactions[player.seat] ?? null}
                onReact={player.seat === mySeat ? () => setPicker(true) : undefined}
                longPress={isPhone}
              />
              <span
                className={`seat-tag ${player.isTaker ? 'taker' : player.isPartner ? 'partner' : ''}`}
                style={{ left: tag.x, top: tag.y }}
              >
                {player.isTaker ? 'preneur' : player.isPartner ? 'appelé' : player.cardCount}
              </span>
            </div>
          );
        })}

        <AnimatePresence>
          {deckReady && cards.map((c) => (
            <PlayingCard
              key={c.key}
              card={c.card ? { id: c.card } as never : null}
              placement={c.placement}
              width={c.width}
              height={c.height}
              faceUp={c.faceUp}
              playable={c.playable}
              muted={c.muted}
              extra={c.extra}
              deck="tarot"
              instant={instant}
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
              <motion.div className="scrim"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                onClick={() => setMenu(false)} />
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
          <RulesSheet gameId="tarot" label="Tarot" onClose={() => setRules(false)} />
        )}
        </AnimatePresence>

        {/* UN SEUL panneau, flottant, toujours là : il dit de quoi on attend
            qui, et quand c'est à vous il porte en plus ce qu'on vous demande.
            Il ne prend pas sa hauteur sur le tapis — une barre qui grandit de
            cinq boutons ferait glisser toute la table, mesuré à cent neuf
            pixels sur un téléphone, à chaque fois que c'est à vous. */}
        <TurnSheet
          ref={barRef}
          game={game}
          busy={busy}
          picked={picked}
          lift={prompt.lift}
          corner={prompt.corner}
          onBid={(bid) => void send({ k: 'bid', bid })}
          onCall={(cardId) => void send({ k: 'call', cardId })}
          onEcart={() => void send({ k: 'ecart', cardIds: picked })}
        />

        {game.phase === 'scored' && !game.finished && (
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
      </div>

    </div>
  );
}

// ── Ce qu'on vous demande, posé sur le tapis ─────────────────────────────────

const TurnSheet = forwardRef<HTMLDivElement, {
  game: TarotView;
  busy: boolean;
  picked: string[];
  lift: number;
  corner: boolean;
  onBid: (bid: Contract | 'pass') => void;
  onCall: (cardId: string) => void;
  onEcart: () => void;
}>(function TurnSheet({ game, busy, picked, lift, corner, onBid, onCall, onEcart }, ref) {
  const you = game.you;
  const myTurn = you !== null && game.turn === you.seat;

  return (
    <div
      className={`bid turn-sheet ${corner ? 'corner' : ''}`}
      style={{ ['--bid-lift' as string]: `${lift}px` }}
      ref={ref}
    >
      <p className="act-hint">{hintFor(game)}</p>

      {you && myTurn && game.phase === 'bidding' && (
        <div className="act-row">
          <button className="btn ghost" disabled={busy} onClick={() => onBid('pass')}>
            Je passe
          </button>
          {you.biddable.map((c) => (
            <button key={c} className="choice compact" disabled={busy} onClick={() => onBid(c)}>
              {CONTRACT_LABEL[c]}
              <small>{CONTRACT_HINT[c]}</small>
            </button>
          ))}
        </div>
      )}

      {you && myTurn && game.phase === 'calling' && (
        <div className="king-row">
          {you.callable.map((id) => (
            <button key={id} className="king" disabled={busy}
                    onClick={() => onCall(id)} aria-label={cardLabel(id)}>
              <CardFace card={id} deck="tarot" />
            </button>
          ))}
        </div>
      )}

      {you && myTurn && game.phase === 'ecart' && (
        <div className="act-row">
          <button
            className="btn primary"
            disabled={busy || you.ecart!.count !== picked.length}
            onClick={onEcart}
          >
            Écarter
          </button>
        </div>
      )}
    </div>
  );
});

function hintFor(game: TarotView): string {
  const mine = game.you !== null && game.turn === game.you.seat;
  const who = game.players[game.turn]?.name ?? '…';

  switch (game.phase) {
    case 'dealing': return 'Distribution…';
    case 'bidding': return mine ? 'À toi de parler.' : `${who} annonce…`;
    case 'calling': return mine ? 'À toi d’appeler.' : `${who} appelle une carte…`;
    case 'chien':   return 'Le chien est retourné.';
    case 'ecart': {
      if (!mine) return `${who} fait son écart…`;
      const left = (game.you?.ecart?.count ?? 0) - 0;
      return left > 0 ? `À toi d’écarter — ni roi, ni bout, ni excuse.` : 'À toi d’écarter.';
    }
    case 'scored':  return game.allPassed ? 'Personne n’a pris. On redonne.' : 'Donne terminée.';
    default:        return mine ? 'À toi de jouer.' : `${who} joue…`;
  }
}

// ── Récap et fin ─────────────────────────────────────────────────────────────

function Recap({ game, busy, onContinue }: {
  game: TarotView; busy: boolean; onContinue: () => void;
}) {
  const mine = game.you?.seat ?? -1;

  if (game.allPassed) {
    return (
      <div className="verdict">
        <motion.div className="sheet recap"
          initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}>
          <h2>Personne n’a pris</h2>
          <p className="sheet-sub">On rebat, et l’on redonne au suivant.</p>
        </motion.div>
      </div>
    );
  }

  const score = game.score!;
  const won = score.delta[mine] > 0;

  return (
    <div className="verdict">
      <motion.div className="sheet recap"
        initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}>
        <h2 className={won ? 'ok' : score.delta[mine] < 0 ? 'ko' : ''}>
          {score.diffHalf >= 0 ? 'Contrat réussi' : 'Chute'}
        </h2>
        <p className="score-line">
          {points(score.takerHalf)} points pour {points(score.targetHalf)} — {score.bouts} bout
          {score.bouts > 1 ? 's' : ''}
          {score.petitAuBout ? ' · petit au bout' : ''}
        </p>

        <table className="standings">
          <tbody>
            {game.players.map((p) => p && (
              <tr key={p.seat} className={p.seat === mine ? 'me' : ''}>
                <td>{p.name}{p.isTaker ? ' · preneur' : p.isPartner ? ' · appelé' : ''}</td>
                <td className={`pts ${score.delta[p.seat] > 0 ? 'up' : score.delta[p.seat] < 0 ? 'down' : ''}`}>
                  {signed(score.delta[p.seat])}
                </td>
                <td className="pts">{game.scores[p.seat]}</td>
              </tr>
            ))}
          </tbody>
        </table>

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

function MatchEnd({ game, busy, onRematch, onLobby }: {
  game: TarotView; busy: boolean; onRematch: () => void; onLobby: () => void;
}) {
  const won = game.winner === game.you?.seat;
  const ranked = game.players.flatMap((p) => (p ? [p] : []))
    .sort((a, b) => game.scores[b.seat] - game.scores[a.seat]);

  return (
    <div className="verdict">
      {won && <Confetti />}
      <motion.div className="sheet recap"
        initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}>
        <h2 className={won ? 'ok' : 'ko'}>{won ? 'Partie gagnée !' : 'Partie terminée'}</h2>
        <table className="standings">
          <tbody>
            {ranked.map((p, i) => (
              <tr key={p.seat} className={p.isYou ? 'me' : ''}>
                <td>{i + 1}.</td>
                <td>{p.name}</td>
                <td className="pts">{signed(game.scores[p.seat])}</td>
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

function SideMenu(
  { game, onClose, onExit, onRules }: { game: TarotView; onClose: () => void; onExit: () => void; onRules: () => void },
) {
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
        <dt>Donne</dt><dd>{game.played + 1} sur {game.deals}</dd>
        <dt>À la table</dt><dd>{game.seatCount} joueurs</dd>
      </dl>
      <table className="standings">
        <tbody>
          {game.players.map((p) => p && (
            <tr key={p.seat} className={p.isYou ? 'me' : ''}>
              <td>{p.name}</td>
              <td className="pts">{signed(game.scores[p.seat])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {game.history.length > 0 && (
        <table className="standings">
          <tbody>
            {game.history.slice(-8).reverse().map((d, i) => (
              <tr key={game.history.length - i}>
                <td>{game.players[d.taker]?.name}</td>
                <td>{d.contract}</td>
                <td className={`pts ${d.gap >= 0 ? 'up' : 'down'}`}>{signed(d.gap)}</td>
              </tr>
            ))}
          </tbody>
        </table>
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

export type { Box };
