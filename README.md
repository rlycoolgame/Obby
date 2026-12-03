# Obby? More like… OH NO.

A test-game obby for **1–4 players**. Solo mode for lone wolves, 2–4 player party rooms for friendship, betrayal, and Gary.

Built with Three.js + a shared authoritative game core that runs in Node or directly in the browser. No assets, no build step, all ragdolls are locally sourced.

## Run it

```bash
npm install
npm start
```

Open **http://localhost:3300**. To play multiplayer, open 2–4 browser tabs (or share the URL on your network), create a party, share the 4-letter code, and press Start.

## Test it

```bash
npm test
```

The protocol test boots the server and connects simulated players to verify:
- solo auto-start and solo puzzle adaptations
- 2-player and 4-player plate gates (distinct plates required, no stacking)
- checkpoints, death, respawn
- cannon auto-yeet, sky plate, stairs, finish, podium
- Grim assignment, smite, revive, ghost bridge
- room capacity (4 max)

## Controls

| Key | Action |
| --- | --- |
| WASD / arrows | Move |
| Space | Jump |
| Shift | Sprint |
| Mouse | Orbit camera (click game to capture) |
| Q | Grim: smite nearby player |
| E | Grim: revive nearby corpse |
| F | Grim: make the ghost bridge real for 5s |
| R | Ragdoll on demand (for science) |
| M | Mute |

### iPad / touch

- Left virtual joystick to move, drag the right side of the screen to orbit the camera.
- Big **JUMP**, **SPRINT** toggle, and **RAGDOLL** buttons.
- Grim powers appear as touch buttons when you hold the power.
- Fullscreen button (⛶) and safe-area-aware layout for notched iPads.
- Works in landscape or portrait; landscape is recommended for maximum obby dignity.

## The course

1. **Hoppy Bois** – gentle jumps.
2. **Buddy Button Bay** – stand on distinct glowing plates. 2 players = 2 plates, 3 = 3, 4 = 4. Solo only needs one.
3. **Sweeper Street** – jump rotating bars, or take the ghost bridge if Grim is generous.
4. **The Sacrifice** – one hero holds the plate while everyone else runs. Once they're safe, the hero is rescued. Solo: the door just opens.
5. **Yeet Cannon** – one player climbs in, another hits the big red button. The launched player hits the sky plate, deploying stairs for the peasants.
6. **The End?** – moving platforms to the trophy.

Every 45 seconds a random player becomes **💀 Grim**, holding the power between life and death. Use it responsibly-ish.

## Architecture

- `shared/game-server.js` – authoritative room/game logic (20 Hz snapshots, triggers, gates, powers, respawns). Runs in Node and in the browser.
- `server.js` – optional Express + WebSocket host for local/Node play and protocol tests.
- `public/transport.js` – in-memory local sockets and PeerJS adapters.
- `shared/course.js` – one course definition used by server triggers and client rendering/collision.
- `public/client.js` – input, third-person camera, platforming physics, networking, HUD.
- `public/world.js` – Three.js scene, doors, plates, sweepers, moving platforms, ghost bridge.
- `public/ragdoll.js` – verlet ragdolls + confetti.
- `public/audio.js` – WebAudio bleeps and boings.
- `test/protocol.test.js` – simulated multiplayer clients.
## Publishing / playing from a link

The static client is fully self-contained and can be hosted on GitHub Pages (the repo root redirects to `public/`):

- **Solo** runs the authoritative game server inside the tab. It works offline after the page loads.
- **Multiplayer** is peer-hosted: the host's tab runs the room, and guests connect over PeerJS/WebRTC. The host tab must stay open. No backend server is required.

The Node server is optional (`npm start`) and runs the exact same game logic for local hosting and protocol tests.
