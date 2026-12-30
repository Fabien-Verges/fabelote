import { Suspense, useEffect } from 'react';
import AboutScreen from './screens/AboutScreen';
import HomeScreen, { clearInviteCode } from './screens/HomeScreen';
import RoomScreen from './screens/RoomScreen';
import ClaimModal from './components/ClaimModal';
import Toasts from './components/Toasts';
import { loadDeck } from './lib/cards';
import * as voice from './lib/voice';
import * as sfx from './lib/sfx';
import { emit, rememberCode, rememberIdentity, socket, storedCodes, storedIdentity } from './socket';
import { gameOf } from './games/registry';
import { absorbHello, getState, pushToast, setState, useApp } from './store';
import type {
  GameCatalogueEntry, GameMessage, GameStateView, Identity, PausedSummary, RoomSummary, RoomView,
} from './types';

/**
 * Someone new has sat down — and only that. Compared by NAME rather than by seat,
 * because the lobby lets everyone drag themselves from one chair to another and a
 * seat-index diff would ring on every move. Bots are left out: whoever adds one
 * already hears it, and nobody else needs telling.
 */
function announceArrivals(before: RoomView | null, after: RoomView): void {
  // On the first state of a room every chair looks new, including our own.
  if (!before || before.code !== after.code) return;
  // Deliberately the lobby only: nobody joins a game in progress, and a player
  // taking their seat back from a stand-in bot has enough happening on screen.
  if (after.phase !== 'lobby') return;

  const known = new Set(
    before.seats.flatMap((s) => (s && !s.isBot ? [s.name] : []))
  );
  const arrived = after.seats.some((s) => s && !s.isBot && !s.isYou && !known.has(s.name));
  if (arrived) sfx.joined();
}

/** Re-asks which paused games we could pick up. The answer depends on our
 *  nickname and on the codes this browser remembers, so it changes over time. */
export async function refreshPaused(): Promise<void> {
  const ack = await emit<{ paused: PausedSummary[] }>('paused:list', { codes: storedCodes() });
  if (ack.ok) setState({ paused: ack.paused });
}

export default function App() {
  const room = useApp((s) => s.room);
  const game = useApp((s) => s.game);
  const route = useApp((s) => s.route);

  useEffect(() => {
    // The sprite is heavy; fetch it while the player is still in the lobby so the
    // table opens instantly. Failure here must never block the app.
    loadDeck().catch(() => {});

    // ?code=ABCDE from an invite link. Read once, cleared after a successful join.
    const code = new URLSearchParams(window.location.search).get('code');
    if (code) setState({ pendingCode: code.trim().toUpperCase().slice(0, 5) });

    async function sayHello() {
      const stored = storedIdentity();
      if (!stored.name) return;   // no nickname yet: the home screen will ask

      const ack = await emit<Identity & {
        room: RoomView | null; game: GameStateView | null; paused: PausedSummary[];
        games: GameCatalogueEntry[]; voice: boolean;
      }>('hello', {
        playerId: stored.playerId,
        token:    stored.token,
        name:     stored.name,
        avatar:   stored.avatar,
        codes:    storedCodes(),
      });
      if (!ack.ok) return;

      const identity: Identity = {
        playerId: ack.playerId, token: ack.token, name: ack.name, avatar: ack.avatar,
      };
      rememberIdentity(identity);
      setState({ identity });
      absorbHello(ack);
    }

    const onConnect = () => {
      setState({ connected: true });
      void sayHello();
    };
    const onDisconnect = () => setState({ connected: false });

    // The voice roster rides inside room:state, and syncRoster is the single
    // place the mesh is reconciled — first connection, reload, blip and all.
    const onRoomState = (view: RoomView) => {
      // Read before the write: this is the only place holding both sides.
      announceArrivals(getState().room, view);
      // A room back in its own lobby has no game, by definition — and this is
      // the only signal that says so, because a table with no match produces no
      // game view for the server to broadcast. Dropping it here is what carries
      // everybody from an abandoned match back to the waiting screen.
      setState(view.phase === 'lobby'
        ? { room: view, game: null, gameEvents: [] }
        : { room: view });
      voice.syncRoster(view.voice ?? []);
    };

    // Snapshot plus feed. Step 3 only consumes the snapshot; the event list is
    // what the animation queue will replay once the table is dressed up.
    const onGameState = (message: GameMessage) => setState({
      game:        message.view,
      gameEvents:  message.events,
      gameSeq:     message.seq,
      gameInstant: message.full,
    });
    const onLobby     = (rooms: RoomSummary[]) => setState({ lobbyRooms: rooms });

    // Leaving takes our seat away, so no room:state can reach us any more —
    // this is the only signal that we are out. It lands on every open tab.
    const onLeft = () => {
      voice.teardown();
      setState({ room: null, game: null, gameEvents: [] });
      // A paused game we just stepped out of belongs on the home screen straight
      // away, not after the next reload.
      void refreshPaused();
    };

    const onKicked = (payload: { by: string }) => {
      voice.teardown();
      setState({ room: null, game: null });
      pushToast(`${payload.by} t’a exclu du salon.`, 'warn');
    };

    const onClosed = () => {
      voice.teardown();
      setState({ room: null, game: null });
      pushToast('Le salon a été fermé.', 'info');
    };

    const onToast = (t: { level: 'info' | 'warn' | 'error'; message: string }) =>
      pushToast(t.message, t.level);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('room:state', onRoomState);
    socket.on('game:state', onGameState);
    socket.on('lobby:rooms', onLobby);
    socket.on('room:left', onLeft);
    socket.on('room:kicked', onKicked);
    socket.on('room:closed', onClosed);
    socket.on('toast', onToast);

    if (socket.connected) onConnect();

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('room:state', onRoomState);
      socket.off('game:state', onGameState);
      socket.off('lobby:rooms', onLobby);
      socket.off('room:left', onLeft);
      socket.off('room:kicked', onKicked);
      socket.off('room:closed', onClosed);
      socket.off('toast', onToast);
    };
  }, []);

  // Entering a room consumes the invite code, so a refresh does not try to
  // re-join a room we already left.
  useEffect(() => { if (room) clearInviteCode(); }, [room?.code]);

  // Every room we sit in is written down, so a game paused later can be found
  // again from this browser without anybody having copied the link.
  useEffect(() => { if (room) rememberCode(room.code); }, [room?.code]);

  // A heartbeat while we hold a room. The server cannot tell a player waiting
  // quietly for a fourth from a connection nobody is behind any more — an open
  // socket proves neither — and without this it would have to choose between
  // closing live rooms and keeping dead ones for ever.
  useEffect(() => {
    if (!room) return;
    const beat = () => { if (document.visibilityState === 'visible') void emit('awake'); };
    beat();
    const handle = window.setInterval(beat, 60_000);
    return () => clearInterval(handle);
  }, [room?.code]);

  // `game.kind` is the fallback for the case where the game view arrives before
  // the room view. The hello ack carries both, so it does not happen today — but
  // it costs nothing to not depend on that.
  const entry = gameOf(room?.gameId ?? game?.kind);

  return (
    <>
      {/* A paused table belongs in its waiting room, not on a frozen felt behind
          a modal: it is exactly a room waiting to start, and everything you want
          in that moment — who is back, the resume link, the button — lives
          there. The deal is still in the store, untouched, for when it resumes. */}
      {/* `youAreAtLobby` is the one case where two players at the same table are
          looking at different screens: the match is over, the scoreboard is
          still live for whoever wants it, and this one has stepped back to the
          waiting room. Everything else about the room is shared as ever. */}
      {route === 'about'
        ? <AboutScreen />
        : room?.paused || room?.youAreAtLobby
        ? <RoomScreen />
        : game && entry
          ? (
            // The board is a lazy chunk. The fallback is the bare felt rather
            // than a spinner: it flashes for a frame at most on a same-origin
            // chunk, and a white page mid-deal would read as a crash.
            <Suspense fallback={<div className="game-screen"><div className="felt" /></div>}>
              <entry.Board />
            </Suspense>
          )
          : room ? <RoomScreen /> : <HomeScreen />}
      <ClaimModal />
      <Toasts />
    </>
  );
}
