# Deathrun

A low-poly **toy-box-in-the-sky** deathrun party game for desktop and iPad browsers. One player is the **Trapper** in an overhead booth; everyone else is a **Runner** trying to reach the finish. The Trapper triggers traps with number keys or large touch buttons. Runners can jump, sprint, and slide under gates, bars, lasers, and crushers.

- **2–8 players**, host-controlled 1–10 rounds (default 5), rotating Trapper.
- **Five maps:** Candy Cloud Circuit, Lava Lollipop Ridge, Windup Toy Workshop, Frosty Fizz Peaks, Crayon Canyon.
- **Seeded trap layouts** shared by every player, with fixed fair run-ups and jump/slide-safe spacing.
- **Sliding:** burst speed, low hitbox, lean-back pose, dust trail, slide-jump, slope/ramp boosts, and a one-second cooldown.
- **Public server browser**, private five-letter room codes, host migration, stale-room filtering, and reconnect handling.
- **Touch-first iPad support:** dual-zone multi-touch joystick/camera, Jump/Slide/Sprint buttons, tappable trap controls, safe-area layout, orientation card, quality scaling, and Add to Home Screen support.
- **Customization:** candy swatches or a custom color, saved in `localStorage`, with a rotating 3D preview.

## Run locally

No build step is required. Serve the folder over HTTP (ES modules do not run from `file://`):

```bash
python3 -m http.server 3300 --bind 0.0.0.0
# open http://localhost:3300
```

With the placeholder Supabase config, the game runs in **local demo mode**: public rooms and room codes work between tabs in the same browser. This is the fastest way to test hosting, joining, rounds, traps, and touch controls. Add Supabase keys for real internet multiplayer.

## Supabase setup (internet multiplayer)

The game is static; Supabase provides the public room list, room membership, heartbeats, and Realtime gameplay messages.

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor**, paste all of `supabase-schema.sql`, and run it. It creates:
   - `rooms` — public/private room metadata, map, status, player count, heartbeat.
   - `room_players` — per-room player rows and last-seen timestamps.
   - Demo-friendly anon RLS policies and grants.
3. Open **Project Settings → API** and copy:
   - **Project URL**
   - **anon public key** (not the `service_role` key)
4. Put them in `config.js`:

   ```js
   export const SUPABASE_URL = 'https://YOUR_PROJECT.supabase.co';
   export const SUPABASE_ANON_KEY = 'YOUR_ANON_PUBLIC_KEY';
   ```

5. Realtime **Broadcast** and **Presence** are used for gameplay, so no table replication is required. If your project has Realtime disabled, enable it in the Supabase dashboard.

The anon key is intended to be public in a browser game. Never put a `service_role` key in `config.js`. The included RLS policies are intentionally permissive for a small party game; tighten them with Supabase Auth before using it for anything sensitive.

## Deploy to GitHub Pages

1. Push the repository to GitHub.
2. In **Settings → Pages**, choose **Deploy from a branch**, `main`, `/(root)`.
3. Open `https://<your-user>.github.io/<repo>/`.

All paths are relative, so project pages work without a custom build. `.nojekyll` is included.

## Test with two browser tabs

1. Open the game in tab A and tab B.
2. In A: enter a name → **Host** → choose public/private, map, rounds → **Create room**.
3. In B: **Join by Code** → enter the five-letter code from A's lobby.
4. In A: press **Start match** (enabled at 2 players).
5. The first Trapper is the host. After each round, the role rotates and the next round starts automatically. The final scoreboard returns to the lobby.

To test the public server list, host a public room in A, then use **Play** in B and press **Refresh**.

## Test on iPad / iPhone

1. Open the same GitHub Pages URL in Safari.
2. Rotate to landscape. Touch controls appear automatically; a keyboard still works if attached.
3. Drag the left thumb to move, drag the right side to orbit the camera, and use **JUMP / SLIDE / SPRINT**.
4. As Trapper, tap the labeled trap buttons along the bottom/right. Each shows its cooldown.
5. Optional: **Share → Add to Home Screen**, then launch from the icon for standalone fullscreen play.
6. Audio unlocks on the first tap. Use the speaker button or **Settings → Sound** to mute.

If Safari backgrounds the tab, the game sends an away notice and reconnects/heartbeats when it returns. A player away too long is treated as disconnected so the round does not freeze.

## Controls

| Action | Desktop | Touch |
|---|---|---|
| Move | WASD | Left virtual joystick |
| Camera | Drag mouse / wheel | Drag right side |
| Jump | Space | JUMP button |
| Sprint | Shift | SPRINT button or push joystick fully forward |
| Slide | C or Left Ctrl while sprinting | SLIDE button |
| Trapper traps | Number keys or click | Tap trap buttons |
| Mute | M | Speaker button |

## Files

- `index.html` — menus, lobby, HUD, touch controls, PWA metadata.
- `style.css` — toy-block cards, inputs, HUD, responsive/touch layout.
- `game.js` — renderer, game state, rounds, physics, sliding, camera, UI, audio.
- `maps.js` — five map definitions and seeded course/trap-slot generation.
- `traps.js` — trap models, animation, cooldowns, collision/effect volumes.
- `world.js` — low-poly world building, characters, collision and hazards.
- `controls.js` — keyboard, mouse, multi-touch joystick/buttons, saved settings.
- `network.js` — Supabase transport plus same-browser local demo transport.
- `config.js` — Supabase URL and anon key.
- `supabase-schema.sql` — tables, indexes, grants, and RLS policies.
- `manifest.json`, `icons/` — Add to Home Screen metadata and icons.
- `vendor/` — Three.js and the Supabase browser client (no CDN dependency).

## Implementation notes

- The host is authoritative for round flow, trapper rotation, trap cooldowns, scores, and round results. Runner movement is client-simulated for responsiveness and sent at 20 Hz with interpolation for remote players; trap layouts use the host's shared seed.
- Trap positions are chosen only from fixed, reachable slots. Platform gaps stay within sprint-jump range, and slide traps have flat run-up space.
- Rendering uses flat-shaded low-poly geometry, fake blob shadows, no real-time shadow maps, capped pixel ratio, and automatic low-quality mode.
- The host heartbeats its room every few seconds. Public listings hide rooms that have not heartbeat recently, and host migration resets an interrupted round gracefully to the lobby.
