import { useCallback, useEffect, useRef, useState } from "react";
import { createPhotonSession, INITIAL_PHOTON_SNAPSHOT, type PhotonSessionFactory, type PhotonSnapshot } from "../../../game/photon";
import { PHOTON_GAME_CONFIG } from "../../../game/photon-config";
import { MATCH_FOUND_MS } from "../../../game/round-transition";
import type { Loadout } from "../../../game/duel/catalog";
import type { Table } from "../../../game/duel/cards";
import { accepts, actionFor, pair, PROTOCOL, type Action, type Command, type Hello, type PeerMatch } from "../../../game/network-message";

export type PeerLink = {
  match: PeerMatch;
  incoming?: Action;
  closed?: "opponent-left" | "error";
  consume: (action: Action) => void;
  send: (table: Table, command: Command) => boolean;
};

export function usePhotonGame(loadout: Loadout, factory: PhotonSessionFactory = createPhotonSession) {
  const [network, setNetwork] = useState<PhotonSnapshot>(INITIAL_PHOTON_SNAPSHOT);
  const [match, setMatch] = useState<PeerMatch | null>(null);
  const [inbox, setInbox] = useState<Action[]>([]);
  const transmit = useRef<PeerLink["send"]>(() => false);

  useEffect(() => {
    let current = true;
    let hello: Hello | null = null;
    let peer: PeerMatch | null = null;
    let last = "";
    let timer: number | undefined;
    function fail() {
      if (!current) return;
      current = false;
      window.clearTimeout(timer);
      session.disconnect();
      setNetwork({ ...INITIAL_PHOTON_SNAPSHOT, phase: "error" });
    }
    const session = factory({
      onSnapshot(snapshot) {
        if (!current) return;
        if (snapshot.phase !== "ready") {
          setNetwork(snapshot);
          if (snapshot.phase === "error" || snapshot.phase === "opponent-left") {
            current = false;
            window.clearTimeout(timer);
          }
          return;
        }
        if (!snapshot.side || hello) return;
        hello = { type: "hello", v: PROTOCOL, side: snapshot.side, room: snapshot.roomName, nonce: crypto.randomUUID(), loadout };
        timer = window.setTimeout(fail, 12000);
        if (!session.send(hello)) fail();
      },
      onOpponentLeave() {
        if (current) fail();
      },
      onMessage(message) {
        if (!current || !hello || message.side === hello.side || message.room !== hello.room) return;
        if (message.type === "hello") {
          if (peer) return;
          const paired = pair(hello, message);
          if (!paired) return;
          peer = paired;
          window.clearTimeout(timer);
          if (!session.send(hello) || !current) return fail();
          setNetwork({ phase: "ready", roomName: peer.room, side: peer.side, playerCount: 2, error: "" });
          timer = window.setTimeout(() => { if (current) setMatch(paired); }, MATCH_FOUND_MS);
        } else if (peer && message.match === peer.id) {
          setInbox((queue) => queue.length < 6 && !queue.some((entry) =>
            entry.round === message.round && entry.turn === message.turn && entry.step === message.step)
            ? [...queue, message] : queue);
        }
      },
    });
    transmit.current = (table, command) => {
      if (!current || !peer) return false;
      const action = actionFor(peer, table, command);
      const key = [action.round, action.turn, action.step].join("/");
      if (key === last || !accepts(peer, table, action, peer.side)) return false;
      if (!session.send(action)) {
        fail();
        return false;
      }
      last = key;
      return true;
    };
    void session.connect(PHOTON_GAME_CONFIG);
    return () => {
      current = false;
      window.clearTimeout(timer);
      transmit.current = () => false;
      session.disconnect();
    };
  }, [factory, loadout]);

  const send = useCallback<PeerLink["send"]>((table, command) => transmit.current(table, command), []);
  const consume = useCallback((action: Action) => setInbox((queue) => queue[0] === action ? queue.slice(1) : queue), []);
  const closed = network.phase === "opponent-left" || network.phase === "error" ? network.phase : undefined;
  const link: PeerLink | null = match && { match, send, consume, closed, incoming: inbox[0] };
  return { network, link };
}
