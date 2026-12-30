// ── Le tapis du poker ────────────────────────────────────────────────────────
// Un ovale : les joueurs autour, le tableau et le pot au milieu, et devant
// chacun les jetons qu'il vient de miser.
//
// Deux choses guident toute la mise en page.
//
// La MISE POSÉE DEVANT doit se lire sans compter : c'est elle qui dit ce qu'on
// doit suivre, et la chercher dans une liste ferait perdre le fil. Elle est donc
// à sa place physique, entre le joueur et le milieu.
//
// La RELANCE se fait par paliers, pas au curseur. Un curseur au pouce sur un
// téléphone est le meilleur moyen de miser son tapis par accident, et une somme
// qu'on n'a pas voulue est la pire chose qui puisse arriver dans ce jeu.

import './theme.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import PlayingCard from '../../components/PlayingCard';
import CardFace from '../../components/CardFace';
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
import { emit } from '../../socket';
import { pushToast, useApp } from '../../store';
import type { Card, GameEvent, Reaction } from '../../types';
import { STREET_LABEL, chips, type PokerView } from './view';
import {
  Box, Placement, backCardSize, backPlacement, betCap, betPileSize, betPoint, boardCardSize,
  boardPlacement, avatarSize, chipSize, holeCardSize, holePlacement, ownRowTop, potCap,
  markPoint, potMoundPoint, potPileSize, potPoint, seatAnchor, seatPoint, stackDiscCount,
  stackPoint, visualOfN,
} from './geometry';
import { ChipMarks, ChipMound, ChipPile } from './Chips';

interface Rendered {
  key:       string;
  card:      Card | null;
  placement: Placement;
  faceUp:    boolean;
  playable:  boolean;
  muted:     boolean;
  from:      { x: number; y: number } | null;
  /** Une classe de plus sur la carte. `pk-open` : elle porte de l'information. */
  extra?:    string;
  width:     number;
  height:    number;
}

export default function PokerBoard() {
  const game    = useApp((s) => s.game) as PokerView;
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
  /** La porte de sortie, la même aux six tapis. */
  const [exitOpen, setExit] = useState(false);
  /** Les règles du jeu, lisibles sans quitter la table. */
  const [rulesOpen, setRules] = useState(false);
  const [pickerOpen, setPicker] = useState(false);
  const [reactions, setReactions] = useState<Record<number, Reaction>>({});
  const [bubbles, setBubbles] = useState<Record<number, string>>({});
  const [now, setNow] = useState(() => Date.now());
  /** Ouvre les paliers de relance. Deux temps, pour ne pas miser par accident. */
  const [raising, setRaising] = useState(false);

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

  useEffect(() => { setRaising(false); }, [game.turnId]);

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
        case 'dealt':   sfx.dealing(count * 2, 0.05); break;
        case 'blind':   sfx.played(); break;
        case 'board':   sfx.cut(); break;
        case 'handEnd': sfx.dealEnd(false); break;
        case 'busted':  say(e.seat as number, 'Éliminé'); break;
        case 'matchEnd': sfx.matchEnd(game.winner === mySeat); break;
        case 'acted': {
          const seat = e.seat as number;
          sfx.bid(e.action !== 'fold');
          say(seat, {
            fold:  'Je passe',
            check: 'Parole',
            call:  `Suit ${chips(Number(e.amount ?? 0))}`,
            raise: `Relance à ${chips(Number(e.to ?? 0))}`,
            allin: 'Tapis !',
          }[String(e.action)] ?? '');
          break;
        }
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

  // ── Le ramassage des mises ─────────────────────────────────────────────────
  //
  // LE SERVEUR REMET LES MISES À ZÉRO DANS LE MÊME MESSAGE QUE LA CARTE QUI
  // OUVRE LE TOUR SUIVANT. Quand ce tapis apprend que le tour est fini, les
  // jetons ont donc déjà disparu de l'état : il n'y a plus rien à faire glisser.
  // Sans cette mémoire, les mises ne partiraient pas au pot — elles
  // s'évaporeraient, et de l'argent de poker qui s'évapore est le contraire de
  // ce qu'on veut montrer.
  //
  // Ce n'est pas le motif de la belote, qui bascule la CIBLE d'un pli que le
  // serveur laisse en place ; ici il faut retenir la DONNÉE, puis basculer sa
  // cible. Le ressort fait le reste, comme là-bas.
  /**
   * La feuille de récap n'est PAS DANS LE DOCUMENT tant que l'abattage n'a pas
   * été vu.
   *
   * On l'a d'abord seulement rendue transparente, ce qui était plus simple et
   * faux : un bouton invisible garde sa boîte, et le pilote du vérificateur —
   * comme un doigt égaré — pressait « Main suivante » à travers le voile avant
   * que quiconque ait rien vu. Ce qui ne doit pas être touché ne doit pas être
   * là.
   *
   * Remise à faux dès que la phase quitte le comptage, donc l'image où la main
   * se termine trouve déjà l'attente en place : la feuille ne clignote pas.
   */
  const [recapReady, setRecapReady] = useState(false);
  useEffect(() => {
    if (game.phase !== 'scored') { setRecapReady(false); return; }
    if (instant || reduced) { setRecapReady(true); return; }
    const t = window.setTimeout(() => setRecapReady(true), 1350);
    return () => clearTimeout(t);
  }, [game.phase, instant, reduced]);

  const [sweep, setSweep] = useState<{ seat: number; amount: number }[]>([]);
  const lastBets = useRef<number[]>([]);
  const lastHand = useRef<number>(-1);

  useEffect(() => {
    const bets = game.players.map((p) => p?.bet ?? 0);
    const before = lastBets.current;
    const hand = lastHand.current;
    lastBets.current = bets;
    lastHand.current = game.hand;

    // En reconnexion, rien ne vole : on rattrape un état, on ne rejoue pas ce
    // qui s'est passé sans nous. Mouvement réduit, on n'arme rien non plus —
    // tenir une pile périmée six cents millisecondes avec une transition nulle
    // laisserait des jetons au mauvais endroit, ce qui est pire que rien.
    if (instant || reduced) { setSweep([]); return; }
    // Une main neuve remet tout à zéro : ce n'est pas un ramassage, c'est une
    // donne. Sans ce garde-fou, les mises de la main précédente glissaient vers
    // le pot au moment où la suivante était distribuée.
    if (hand !== game.hand) return;

    const gone = before
      .map((amount, seat) => ({ seat, amount }))
      .filter(({ seat, amount }) => amount > 0 && (bets[seat] ?? 0) === 0);
    if (gone.length === 0) return;

    setSweep(gone);
    sfx.gathered();
    // Six cent vingt millisecondes : la belote tient son pli huit cent cinquante
    // parce qu'un pli doit être LU avant d'être balayé. Une mise, elle, est
    // posée là depuis tout le tour et n'a plus rien à apprendre à personne.
    const t = window.setTimeout(() => { setSweep([]); timers.current.delete(t); }, 620);
    timers.current.add(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq, instant, reduced]);

  async function act(event: string, payload?: unknown): Promise<void> {
    setBusy(true);
    const ack = await emit(event, payload);
    setBusy(false);
    if (!ack.ok) pushToast(ack.error);
  }
  const send = (action: unknown) => act('game:action', { turnId: game.turnId, action });

  // Le panneau d'action FLOTTE au-dessus du feutre, calé juste au-dessus de vos
  // deux cartes — comme le panneau d'enchère de la belote. Le tapis garde sa
  // taille ; seule la géométrie apprend ce qu'il masque.
  const prompt = promptLayout(box, holeCardSize(box).height + 10, barBox.height, true);
  const layout: Box = { ...box, inset: prompt.inset };

  const cards = useMemo<Rendered[]>(() => {
    if (box.width === 0) return [];
    const boardSize = boardCardSize(layout);
    const backSize  = backCardSize(layout);
    const holeSize  = holeCardSize(layout);
    const list: Rendered[] = [];
    const shown = game.score?.showdown ?? [];

    // Les dos des adversaires — ou leurs cartes, à l'abattage.
    for (const player of game.players) {
      if (!player || player.seat === mySeat) continue;
      const visual = visualOfN(player.seat, mySeat, count);
      const revealed = shown.find((s) => s.seat === player.seat);
      // À l'abattage on montre les cartes à la taille du tableau : c'est le seul
      // moment où l'on doit LIRE la main d'en face, pas seulement la compter.
      const size = revealed ? boardSize : backSize;

      for (let i = 0; i < Math.max(player.cards, revealed ? 2 : 0); i++) {
        const card = revealed?.cards[i] ?? null;
        list.push({
          key: `back-${player.seat}-${i}`,
          card,
          placement: backPlacement(layout, visual, count, i, revealed !== undefined),
          faceUp: card !== null,
          playable: false,
          muted: player.folded,
          from: null,
          width: size.width,
          height: size.height,
        });
      }
    }

    // Le tableau. Marqué `pk-open` : ce sont les cartes qui PORTENT
    // l'information, par opposition aux dos d'en face qui ne disent que « il est
    // encore là ». Un jeton posé dessus rend la main illisible, et c'est cette
    // classe que le vérificateur de tapis surveille.
    game.board.forEach((card, i) => {
      list.push({
        key: `card-${card.id}`,
        card,
        placement: boardPlacement(layout, i, Math.max(3, game.board.length)),
        faceUp: true, playable: false, muted: false, from: null, extra: 'pk-open',
        width: boardSize.width, height: boardSize.height,
      });
    });

    // Les vôtres.
    if (you) {
      you.hole.forEach((card, i) => {
        list.push({
          key: `card-${card.id}`,
          card,
          placement: holePlacement(layout, i, count),
          faceUp: true, playable: false, muted: false, from: null, extra: 'pk-open',
          width: holeSize.width, height: holeSize.height,
        });
      });
    }

    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, layout.width, layout.height, mySeat, you, count]);

  const turnLeft = game.turnDeadline === null ? null
    : Math.max(0, Math.round((game.turnDeadline - (now + skew)) / 1000));
  const turnFrac = game.turnDeadline === null || !game.turnTotal ? null
    : Math.min(1, Math.max(0, 1 - (game.turnDeadline - (now + skew)) / game.turnTotal));
  const pot = potPoint(layout);
  const o = you?.options ?? null;

  // CE QUI EST AU MILIEU N'EST PAS `game.pot`.
  //
  // Le serveur additionne `paid`, qui est CUMULÉ sur toute la main, tandis que
  // `bet` n'est que le tour en cours : `bet` est donc contenu dans `paid`.
  // Dessiner un tas de `game.pot` au milieu ET des piles de `bet` devant chacun
  // compterait les mêmes jetons deux fois, et le tapis mentirait sur la somme
  // en jeu.
  //
  // Une vraie table a déjà la réponse, et c'est celle-ci : ce qui est au milieu,
  // c'est le pot MOINS les mises du tour, parce que les mises sont encore devant
  // leurs joueurs. Le croupier ne les ramasse qu'à la fin du tour, et c'est
  // exactement ce qu'on dessine.
  //
  // AU PRÉFLOP `middle` VAUT ZÉRO, et c'est la preuve que la règle est juste :
  // avant que quiconque ait parlé, le pot n'est que les deux blindes, et elles
  // sont devant leurs joueurs, pas au milieu. Il n'y a rien à dessiner au
  // centre — et c'est bien ce qu'on voit sur une vraie table.
  const betSum = game.players.reduce((sum, p) => sum + (p?.bet ?? 0), 0);
  // Et pendant qu'une mise GLISSE vers le pot, elle n'y est pas encore : on la
  // retranche aussi, sinon le tas du milieu compterait une seconde fois
  // l'argent qu'on est justement en train de regarder y arriver. Le pot grossit
  // à l'instant où les jetons se posent, comme sur une table.
  const flying = sweep.reduce((sum, x) => sum + x.amount, 0);
  const middle = Math.max(0, game.pot - betSum - flying);

  /**
   * Le pot qui part vers son gagnant, un tas par (pot × gagnant).
   *
   * Aucune minuterie : les piles sont rendues tout de suite, avec un RETARD sur
   * leur ressort. Pendant ce retard elles se tiennent à leur point de départ,
   * invisibles ; puis elles partent. C'est le ressort qui fait le trajet, comme
   * partout ailleurs sur ce tapis.
   *
   * Le montant affiché est une part arrondie, et c'est un MOUVEMENT, pas de la
   * comptabilité : le chiffre qui fait foi est le solde que le récap imprime.
   * Le client n'a pas la règle de partage du serveur et n'a pas à s'en faire
   * pousser une pour qu'une animation tombe juste au jeton près.
   */
  const shares = useMemo(() => {
    const score = game.score;
    if (!score || game.finished) return [];
    return score.pots.flatMap((p, i) =>
      p.winners.map((seat) => ({
        key: `pot${i}-${seat}`,
        seat,
        amount: Math.round(p.amount / Math.max(1, p.winners.length)),
      })),
    );
  }, [game.score, game.finished]);

  const narrowMound = layout.width < 560;
  const chipD    = chipSize(layout, count);
  const betBox   = betPileSize(layout, count);
  const moundBox = potPileSize(layout);
  const moundD   = chipSize(layout, 4) * (narrowMound ? 0.9 : 1);
  const mound    = potMoundPoint(layout);
  const stackDiscs = stackDiscCount(layout, count);
  const swept = new Map(sweep.map((x) => [x.seat, x.amount]));

  return (
    <div className="game-screen game-poker">
      {/* La taille de l'avatar est POSÉE ICI, pas laissée au `9vmin` du CSS
          commun : c'est le seul moyen pour que la géométrie sache exactement
          quelle place un badge occupe, et donc où poser ce qui l'entoure. */}
      <div
        className="felt"
        ref={tableRef}
        style={{ ['--seat-avatar' as string]: `${Math.round(avatarSize(box, count))}px` }}
      >
        <div className="score">
          <div className="score-row">
            <span className="score-side"><em>Blindes</em><strong>{game.smallBlind}/{game.bigBlind}</strong></span>
            <span className="score-side"><em>Main</em><strong>{game.hand + 1}</strong></span>
          </div>
        </div>

        {/* Le CHIFFRE reste le total : c'est le nombre dont un joueur a besoin
            — ce pour quoi il joue — et celui qu'un croupier annonce. Le TAS,
            lui, montre ce qui est réellement au milieu. Les deux divergent
            pendant un tour et se rejoignent quand il finit, ce qui est
            exactement vrai d'une vraie table : l'écart n'est pas un défaut. */}
        {box.width > 0 && (
          <div className="pot" style={{ left: pot.x, top: pot.y }}>
            <strong>{chips(game.pot)}</strong>
            <small>au pot · {STREET_LABEL[game.phase]}</small>
          </div>
        )}
        {box.width > 0 && (
          <ChipPile
            value={shares.length > 0 ? 0 : middle}
            at={mound}
            size={moundBox}
            d={moundD}
            cap={potCap(layout)}
            cols={2}
            figure={false}
            instant={instant}
          />
        )}

        {/* Le pot vers son gagnant. Il part du milieu, à l'échelle des choses
            qu'on emporte dans un siège, et le récap le laisse passer avant de
            se montrer. */}
        <AnimatePresence>
          {box.width > 0 && !instant && !reduced && shares.map((share) => (
            <ChipPile
              key={share.key}
              value={share.amount}
              at={seatPoint(layout, visualOfN(share.seat, mySeat, count), count)}
              size={moundBox}
              d={moundD}
              cap={potCap(layout)}
              cols={2}
              figure={false}
              from={mound}
              flying
              scale={0.42}
              delay={0.5}
            />
          ))}
        </AnimatePresence>

        {game.players.map((player) => {
          if (!player) return null;
          const visual = visualOfN(player.seat, mySeat, count);
          const anchor = seatAnchor(layout, visual, count);
          const stack  = stackPoint(layout, visual, count);
          const mark   = markPoint(layout, visual, count);
          const bet    = betPoint(layout, visual, count);
          const isTurn = game.turn === player.seat && !player.folded && !player.allIn && !player.out;
          const marks  = !player.out && !player.allIn && stackDiscs > 0;

          return (
            <div key={player.seat}>
              <TableSeat
                player={player}
                // Ancrage centré pour tous : la table est un ovale, pas un carré,
                // et les ancrages par bord de TableSeat supposent quatre côtés.
                visual={2}
                x={anchor.x}
                y={anchor.y}
                isTurn={isTurn}
                /* Le paquet est remplacé ici par les trois marqueurs posés
                   plus bas : au poker, savoir qui donne ne suffit pas — les
                   deux blindes changent la façon dont on parle, et un paquet ne
                   sait pas les dire. */
                isDealer={false}
                isTaker={false}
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

              {/* Le tapis, à gauche du visage. C'est la moitié de l'information.
                  Les disques disent l'ordre de grandeur, le chiffre dit le
                  reste ; sous onze pixels ils disparaissent, parce qu'un jeton
                  qu'on ne distingue pas d'un point n'est pas un jeton. */}
              <span
                className={`seat-tag ${
                  stack.anchored ? (stack.side < 0 ? 'to-left' : 'to-right') : ''} ${
                  player.out ? 'out' : player.allIn ? 'allin' : 'stack'}`}
                style={{ left: stack.x, top: stack.y }}
              >
                {/* Les disques du côté du DEHORS, le chiffre contre le visage :
                    c'est le chiffre qu'on cherche des yeux, et il ne doit pas
                    s'éloigner de la tête à laquelle il appartient. */}
                {marks && stack.side < 0 && (
                  <ChipMarks value={player.stack} n={stackDiscs} d={chipD} side={-1} />
                )}
                {player.out ? 'éliminé' : player.allIn ? 'tapis'
                  /* Le compte ne roule QUE quand ça monte, et seulement en
                     dessous de dix mille, là où `chips()` rend le nombre exact :
                     au-delà il l'abrège en « 12,4k », et faire défiler une
                     abréviation n'aurait aucun sens. */
                  : player.stack < 10000
                    ? <Count value={player.stack} rollDown={false} duration={420} />
                    : chips(player.stack)}
                {marks && stack.side > 0 && (
                  <ChipMarks value={player.stack} n={stackDiscs} d={chipD} side={1} />
                )}
              </span>

              {/* Bouton, petite ou grosse blinde, dans le bandeau réservé
                  au-dessus du visage. Un seul par siège : le bouton est aussi
                  petite blinde en tête-à-tête, et c'est cette règle-là qu'on
                  veut voir affichée, pas deux pastilles superposées. */}
              {(player.isButton || player.blind) && (
                <span
                  className={`pk-mark ${player.isButton ? 'd' : player.blind === 'small' ? 'sb' : 'bb'}`}
                  style={{ left: mark.x, top: mark.y }}
                  title={player.isButton ? 'C’est lui qui donne'
                    : player.blind === 'small' ? 'Petite blinde' : 'Grosse blinde'}
                >
                  {player.isButton ? 'D' : player.blind === 'small' ? 'PB' : 'GB'}
                </span>
              )}

              {/* Ce qu'il vient de pousser, posé entre lui et le milieu. Elle
                  sort de son siège la première fois qu'elle paraît, plutôt que
                  de se matérialiser devant lui. */}
              <ChipPile
                value={player.bet || swept.get(player.seat) || 0}
                at={swept.has(player.seat) ? mound : bet}
                size={betBox}
                d={chipD}
                cap={betCap(layout)}
                scale={swept.has(player.seat) ? 0.55 : 1}
                flying={swept.has(player.seat)}
                from={seatPoint(layout, visual, count)}
                instant={instant}
              />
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
              extra={c.extra ?? ''}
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
          <RulesSheet gameId="poker" label="Poker" onClose={() => setRules(false)} />
        )}
        </AnimatePresence>

        <AnimatePresence>
          {raising && o && (
            <>
              <motion.div className="scrim"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                onClick={() => setRaising(false)} />
              <motion.div className="raise-sheet"
                style={{ bottom: Math.max(8, layout.height - ownRowTop(layout, count) + 10) }}
                initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 18 }}
                transition={{ type: 'spring', stiffness: 340, damping: 32 }}>
                <h3>Relancer à</h3>
                <div className="raise-row">
                  {raiseSteps(game, o).map((step) => (
                    <button
                      key={step.label}
                      className="choice compact"
                      disabled={busy}
                      onClick={() => void send(
                        step.to >= o.allInTo ? { k: 'allin' } : { k: 'raise', to: step.to },
                      )}
                    >
                      {step.label}
                      <small>{chips(step.to)}</small>
                    </button>
                  ))}
                </div>
                <button className="btn ghost wide" disabled={busy}
                        onClick={() => setRaising(false)}>
                  Retour
                </button>
              </motion.div>
            </>
          )}
        </AnimatePresence>

        {game.phase === 'scored' && game.score && !game.finished && recapReady && (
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
          className={`bid act-bar ${prompt.corner ? 'corner' : ''}`}
          style={{ ['--bid-lift' as string]: `${prompt.lift}px` }}
          ref={barRef}
        >
        <p className="act-hint">{hintFor(game)}</p>

        {o && (
          <div className="act-row">
            <button className="btn ghost" disabled={busy || raising}
                    onClick={() => void send({ k: 'fold' })}>
              Se coucher
            </button>
            {o.canCheck ? (
              <button className="btn" disabled={busy || raising}
                      onClick={() => void send({ k: 'check' })}>
                Parole
              </button>
            ) : (
              <button className="btn" disabled={busy || raising || !o.canCall}
                      onClick={() => void send({ k: 'call' })}>
                Suivre {chips(o.toCall)}
              </button>
            )}
            <button className="btn primary" disabled={busy || raising || !o.canRaise}
                    onClick={() => setRaising(true)}>
              Relancer
            </button>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}

/**
 * Les paliers de relance proposés.
 *
 * Des sommes rondes et parlantes plutôt qu'un curseur : la moitié du pot, le
 * pot, le tapis. Chacune est ramenée dans les bornes que le serveur accepte, et
 * les doublons sont retirés — sur un tapis court, « pot » et « tapis » sont
 * souvent la même chose, et proposer deux fois le même bouton fait douter.
 */
function raiseSteps(game: PokerView, o: NonNullable<PokerView['you']>['options']) {
  if (!o) return [];
  const clamp = (n: number) => Math.max(o.minRaiseTo, Math.min(o.allInTo, Math.round(n)));
  const steps = [
    { label: 'Minimum', to: o.minRaiseTo },
    { label: '½ pot',   to: clamp(game.pot * 0.5 + o.toCall) },
    { label: 'Pot',     to: clamp(game.pot + o.toCall) },
    { label: 'Tapis',   to: o.allInTo },
  ];
  const seen = new Set<number>();
  return steps.filter((s) => s.to <= o.allInTo && !seen.has(s.to) && seen.add(s.to) !== undefined);
}

/**
 * Ce que la barre dit, et le seul endroit où VOTRE engagement est écrit.
 *
 * Il est ajouté ici et pas sur le tapis pour deux raisons. C'est une somme
 * PERSONNELLE — la barre est le seul élément du tapis qui ne parle qu'à vous —
 * et c'est au moment de décider qu'on la cherche : « combien j'ai déjà dedans »
 * est la question qui précède « est-ce que je suis ».
 *
 * Et seulement quand elle apprend quelque chose : tant que l'engagement se
 * réduit à la mise du tour, la pile posée devant vous le dit déjà, et le répéter
 * en chiffres serait du bruit.
 */
function hintFor(game: PokerView): string {
  if (game.phase === 'dealing')  return 'Distribution…';
  if (game.phase === 'showdown') return 'Abattage.';
  if (game.phase === 'scored')   return 'Main terminée.';

  const you = game.you;
  const me  = you ? game.players[you.seat] : null;
  const engaged = me && me.paid > me.bet ? ` · ${chips(me.paid)} engagés` : '';

  if (!you?.options) {
    const who = game.players[game.turn]?.name ?? '…';
    return `${who} réfléchit…${engaged}`;
  }
  const o = you.options;
  if (o.canCheck) return `À toi. Rien à suivre.${engaged}`;
  return `À toi. ${chips(o.toCall)} pour suivre.${engaged}`;
}

// ── Récap ────────────────────────────────────────────────────────────────────

function Recap({ game, busy, onContinue }: {
  game: PokerView; busy: boolean; onContinue: () => void;
}) {
  const s = game.score!;
  const mySeat = game.you?.seat ?? -1;
  const won = s.delta[mySeat] > 0;

  return (
    /**
     * Montée seulement une fois l'abattage vu — voir `recapReady` plus haut. Le
     * serveur pose la phase `showdown` puis l'écrase par `scored` sans rien
     * diffuser entre les deux : la vue n'a qu'un seul état de fin, et cette
     * feuille se montait dans la même image que la fin de main. Les mains
     * dévoilées étaient dessinées à la taille du tableau — pour qu'on les LISE —
     * puis recouvertes avant que quiconque ait pu les lire.
     */
    <motion.div className="verdict"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.28 }}>
      <motion.div className="sheet recap"
        initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 26 }}>
        <h2 className={won ? 'ok' : s.delta[mySeat] < 0 ? 'ko' : ''}>
          {won ? `+${chips(s.delta[mySeat])}` : s.delta[mySeat] < 0 ? chips(s.delta[mySeat]) : 'Rien'}
        </h2>

        {/* Le tableau, rappelé ici : sans lui, « deux paires, dames et 6 » est
            une affirmation qu'on ne peut pas vérifier. */}
        {game.board.length > 0 && (
          <div className="recap-board">
            {game.board.map((c) => <CardFace key={c.id} card={c.id} />)}
          </div>
        )}

        {/* LES POTS, dits enfin tout haut. Le serveur envoyait déjà leur détail
            et leurs gagnants ; personne ne l'affichait. Un joueur qui remportait
            un pot annexe ne voyait qu'un solde, sans rien pour l'expliquer —
            alors que les règles y consacrent une section entière. */}
        {s.pots.length > 0 && (
          <div className="pot-list">
            {s.pots.map((p, i) => (
              <div className="pot-row" key={i}>
                <ChipMound value={p.amount} />
                <span className="pot-name">
                  {s.pots.length === 1 ? 'Le pot' : i === 0 ? 'Pot principal' : 'Pot annexe'}
                </span>
                <span className="pot-who">
                  {p.winners.map((w) => game.players[w]?.name ?? '—').join(', ')}
                </span>
                <span className="pot-sum">{chips(p.amount)}</span>
              </div>
            ))}
          </div>
        )}

        {s.showdown.length > 0 ? (
          <table className="standings">
            <tbody>
              {s.showdown.map((entry) => (
                <tr key={entry.seat} className={entry.seat === mySeat ? 'me' : ''}>
                  <td>{game.players[entry.seat]?.name}</td>
                  <td>
                    <span className="recap-hole">
                      {entry.cards.map((c) => <CardFace key={c.id} card={c.id} />)}
                    </span>
                  </td>
                  <td>{entry.label}</td>
                  <td className={`pts ${s.delta[entry.seat] < 0 ? 'faint' : ''}`}>
                    {s.delta[entry.seat] > 0 ? <>+<Count value={s.delta[entry.seat]} /></>
                      : s.delta[entry.seat] < 0 ? chips(s.delta[entry.seat]) : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="sheet-sub">Tout le monde s’est couché.</p>
        )}

        <ConsentButton
          seats={game.players}
          yourSeat={game.you?.seat ?? null}
          readySeats={game.readySeats}
          label="Main suivante"
          disabled={busy}
          onPress={onContinue}
        />
      </motion.div>
    </motion.div>
  );
}

function MatchEnd({ game, busy, onRematch, onLobby }: {
  game: PokerView; busy: boolean; onRematch: () => void; onLobby: () => void;
}) {
  const won = game.winner === game.you?.seat;
  return (
    <div className="verdict">
      {won && <Confetti />}
      <motion.div className="sheet recap"
        initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}>
        <h2 className={won ? 'ok' : 'ko'}>{won ? 'Tournoi gagné !' : 'Éliminé'}</h2>
        <p className="sheet-sub">
          {game.winner !== null ? game.players[game.winner]?.name : '—'} rafle tous les jetons.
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

function SideMenu(
  { game, onClose, onExit, onRules }: { game: PokerView; onClose: () => void; onExit: () => void; onRules: () => void },
) {
  const standings = game.players.flatMap((p) => (p ? [p] : [])).sort((a, b) => b.stack - a.stack);
  return (
    <motion.aside className="side"
      initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
      transition={{ type: 'spring', stiffness: 320, damping: 34 }}>
      <header className="side-head">
        <h2>Le tournoi</h2>
        <button className="side-close" onClick={onClose} aria-label="Fermer">×</button>
      </header>
      <VoiceControls />
      <dl className="side-facts">
        <dt>Blindes</dt><dd>{game.smallBlind} / {game.bigBlind}</dd>
        <dt>Niveau</dt><dd>{game.level + 1}</dd>
        <dt>Montée dans</dt><dd>{game.untilRaise} main{game.untilRaise > 1 ? 's' : ''}</dd>
        <dt>Main</dt><dd>n° {game.hand + 1}</dd>
      </dl>
      <table className="standings">
        <tbody>
          {standings.map((p) => (
            <tr key={p.seat} className={p.isYou ? 'me' : ''}>
              <td>{p.name}</td>
              <td className="pts">{p.out ? '—' : chips(p.stack)}</td>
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
