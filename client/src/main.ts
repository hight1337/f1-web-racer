import * as THREE from "three";
import {
  LIGHTS_MS,
  PREP_MS,
  type ResultEntry,
  type RoomInfo,
} from "@f1web/shared";

/** default practice car wears a Red Bull–style navy livery */
const RED_BULL_NAVY = "#16235f";
import { Game } from "./game/game";
import { NetClient } from "./net/client";
import { Hud } from "./ui/hud";
import { Screens } from "./ui/screens";
import { IS_TOUCH, TouchControls } from "./ui/touch";

const canvas = document.getElementById("game-canvas") as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
// Pin sRGB output explicitly. It's the modern default, but pinning it means a
// three upgrade can't silently shift the colour pipeline out from under the
// hand-tuned tone map / material values.
renderer.outputColorSpace = THREE.SRGBColorSpace;
// Soft sun shadows for all trackside objects (the shadow camera follows the
// car each frame — see scene.updateShadow / game.render). PCFShadowMap, NOT
// PCFSoftShadowMap: PCFSoft ignores shadow.radius entirely, so the whole
// bounded-penumbra design (radius spreads the PCF taps — see scene.ts) only
// actually takes effect under plain PCFShadowMap. Not VSM either: VSM's
// variance blur smears a big ground-level occluder (the car) into an oversized
// dark halo, whereas PCF's penumbra stays bounded to its blur radius. Softness
// is controlled by shadow.radius in scene.ts.
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const hud = new Hud();
const screens = new Screens();
const touch = new TouchControls();
// drives the touch-tuned HUD layout + rotate-to-landscape nudge
if (IS_TOUCH) document.body.classList.add("touch-controls");
// devtools: renderer.info exposes GPU resource counts for leak checks
(window as unknown as Record<string, unknown>).__renderer = renderer;

let net: NetClient | null = null;
let game: Game | null = null;
let room: RoomInfo | null = null;
let selfId = "";

// ---------------------------------------------------------------------------

function endGame() {
  game?.dispose();
  game = null;
}

function leaveOnline() {
  if (net) {
    net.send({ t: "leave" });
    net.close();
    net = null;
  }
  room = null;
  selfId = "";
}

/**
 * The game server is not user-facing configuration: same origin in
 * production (it serves this page), the dev server on :8090 under Vite,
 * and a `?server=wss://...` query override for development only.
 */
function serverUrl(): string {
  const override = new URLSearchParams(location.search).get("server");
  if (override) return override;
  if (location.port === "5173") return `ws://${location.hostname}:8090`;
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}`;
}

function showMenu(invite?: string) {
  endGame();
  leaveOnline();
  screens.showMenu(
    {
      onPractice: startPractice,
      onCreate: (name) =>
        void connectThen(serverUrl(), (n) => n.send({ t: "create", name })),
      onJoin: (name, code) =>
        void connectThen(serverUrl(), (n) => n.send({ t: "join", code, name })),
    },
    invite,
  );
}

// ---- practice --------------------------------------------------------------

function startPractice(trackId: string, laps: number) {
  endGame();
  screens.hideAll();
  const name = localStorage.getItem("f1web.name")?.trim() || "Driver";
  const self = { id: "self", name, color: RED_BULL_NAVY };
  game = new Game({
    renderer,
    hud,
    touch,
    trackId,
    laps,
    self,
    gridIndex: 0,
    onExit: () => showMenu(),
    onSelfFinished: (totalMs, bestLapMs) => {
      const results: ResultEntry[] = [
        { id: "self", name, color: self.color, totalMs, bestLapMs, dnf: false },
      ];
      const finishedGame = game;
      setTimeout(() => {
        // skip if the player already left this session via Esc
        if (game !== finishedGame) return;
        endGame();
        screens.showResults(results, "self", "BACK TO MENU", () => showMenu(), trackId);
      }, 1800);
    },
  });
  game.startCountdown(PREP_MS, LIGHTS_MS, true);
}

// ---- multiplayer -----------------------------------------------------------

async function connectThen(server: string, action: (n: NetClient) => void) {
  try {
    leaveOnline();
    const n = new NetClient();
    await n.connect(server);
    net = n;
    wireNet(n);
    action(n);
  } catch (e) {
    screens.toast((e as Error).message);
  }
}

const lobbyHandlers = {
  onStart: () => net?.send({ t: "start" }),
  onLeave: () => showMenu(),
  onTrack: (trackId: string) => net?.send({ t: "selectTrack", trackId }),
  onLaps: (laps: number) => net?.send({ t: "setLaps", laps }),
};

function wireNet(n: NetClient) {
  n.onDisconnect = () => {
    screens.toast("Disconnected from server");
    net = null;
    showMenu();
  };

  n.on("room", (m) => {
    selfId = m.selfId;
    room = m.room;
    screens.showLobby(lobbyHandlers);
    screens.updateLobby(room, selfId);
  });

  n.on("lobby", (m) => {
    room = m.room;
    screens.updateLobby(room, selfId);
  });

  n.on("error", (m) => screens.toast(m.message));

  n.on("countdown", (m) => {
    room = m.room;
    endGame();
    screens.hideAll();
    const self = m.room.players.find((p) => p.id === selfId);
    if (!self) return;
    game = new Game({
      renderer,
      hud,
      touch,
      trackId: m.room.trackId,
      laps: m.room.laps,
      self,
      gridIndex: Math.max(0, m.gridIds.indexOf(selfId)),
      onExit: () => showMenu(), // Esc = leave the race entirely
      onSelfFinished: (totalMs, bestLapMs) =>
        net?.send({ t: "finished", totalMs, bestLapMs }),
      onSelfState: (s) => {
        if (net?.connected) net.send({ t: "state", s });
      },
    });
    for (const p of m.room.players) {
      if (p.id !== selfId) game.addRemote(p);
    }
    // prep count + lights render locally; lights-out comes from the server
    // after its random hold
    game.startCountdown(m.prepMs, m.lightsMs, false);
  });

  n.on("go", () => game?.go());

  n.on("states", (m) => {
    if (!game) return;
    const t = performance.now();
    for (const s of m.list) {
      if (s.id !== selfId) game.pushRemoteState(s.id, t, s);
    }
  });

  n.on("playerLeft", (m) => game?.removeRemote(m.id));

  n.on("finishCountdown", (m) => game?.startFinishCountdown(m.ms));

  n.on("results", (m) => {
    endGame();
    screens.showResults(m.results, selfId, "BACK TO LOBBY", () => {
      if (net && room) {
        screens.showLobby(lobbyHandlers);
        screens.updateLobby(room, selfId);
      } else {
        showMenu();
      }
    }, room?.trackId);
  });
}

showMenu();

// invite links: ...?join=CODE prefills the join code on the menu so the
// visitor can pick a name before joining the lobby
const inviteCode = new URLSearchParams(location.search)
  .get("join")
  ?.toUpperCase();
if (inviteCode && /^[A-Z]{4}$/.test(inviteCode)) {
  history.replaceState(null, "", location.pathname);
  showMenu(inviteCode);
}
