# Flop Fight: development notes

Back to the [README](../README.md).

## Stack

Vite 8 + TypeScript, three.js 0.187 (WebGL), Rapier 3D 0.21 (`@dimforge/rapier3d-compat`, WASM inlined), wrangler for
Cloudflare Pages. No framework. `npm run dev` (5186), `npm run build`, `npm run preview` (5187), `npm run check`,
`npm run sim [seconds]`, `npm run deploy`.

## Files

| File | What |
|---|---|
| `src/main.ts` | Boot (view first, then the game + Rapier and the baked set by dynamic import), HUD, pointer grab/throw/poke/orbit (touch also tries a ring of rays around a near miss), bell tap, adaptive DPR |
| `src/controls.ts`, `src/moves.ts` | Captured multitouch, keyboard controls, stick projection, move names and timing |
| `Tools/gameplay.ts` | Reproducible control checks using both shipped fighter skeletons |
| `src/game.ts` | The rules: phases drop → fight → count → ko → replay → result; collisions → punch/kick/haymaker damage; kick nags; whiffs; referee brain (knocked down, neutral-corner sneak); bell; grab, poke, throw; rescue; replay frames |
| `src/fighter.ts` | One person: state, AI brain, voice lines, attacks (punch, front kick, windmill haymaker; windup/strike/recover per build), missed-haymaker spin, dazed wobble, flexing, poses, balance substep |
| `src/ragdoll.ts` | Active ragdoll: 14 bodies, joints with Rapier motors, upright torque, puppet-string forces, limb aiming |
| `src/skeleton.ts` | Bone list and the stand-in skeleton per build (aunt, rider, referee) |
| `src/parts.ts`, `src/cabin.ts` | Ragdoll part names and the car's measurements, kept free of Rapier so the view loads before the physics chunk |
| `src/arena.ts` | The car's colliders: floor, roof, walls, end doors, benches, backrests, glass screens, grab poles, displays |
| `src/bag.ts`, `src/bagView.ts` | The 茄芷袋 and the paper bag: swing, handoff to a seated passenger, throw back |
| `src/view.ts` | Renderer, lights, people meshes (GLB-skinned or stand-in), dizzy stars, camera |
| `src/set.ts` | The MRT car from TaipeiWalk (`public/models/car.glb`, seats, vertex colours kept in display RGB) |
| `src/shadows.ts` | Contact shadows: an ortho depth camera under the car floor, blurred, on a plane over the floor |
| `src/route.ts` | iPhone audio routing (the same playback policy as TaipeiWalk) |
| `src/characters.ts` | GLB loading (meshopt) and the bone → ragdoll part map |
| `src/audio.ts` | Web Audio: voice clips (shuffled per kind, with fallbacks), synthesised punches/bell/twang/boing/whooshes, reverb, the iOS `playback` audio session |
| `Tools/sim.ts` | Headless match in Node (`npm run sim 120`) on the GLB skeletons (`Tools/bones.ts`), `check` flag asserts no NaN, upright ≥ 60 %, a KO, a punch and a kick landed, a haymaker thrown |
| `Tools/voices.py` | ElevenLabs voice build (reads the key from `~/.config/elevenlabs/tts.key`; only the mp3s ship) |
| `Tools/car.mjs`, `Tools/commuters.mjs` | Export the car, its seats and the two commuters from a TaipeiWalk checkout next to this one |
| `Tools/track.mjs` | The original track 《下一站，換你坐》 from built-in synth voices (needs FFmpeg) |
| `Tools/icons.mjs` | Favicon and home screen icons from `public/glove.svg` |
| `blender/` | MPFB2 pipeline that built the referee (see `docs/ASSETS.md`) |

## Physics

- Fixed substep 1/120 s, up to 6 per frame, 6 solver iterations. Collision groups: world 0x1, ragdoll i
  `0x4 << i`; no self-collision inside one man.
- Muscles are Rapier joint motors (acceleration based, kp = 900 × joint stiffness × strength, critically damped).
  Rapier 0.21 hands back spherical joints as generic joints with no motor methods, so `ragdoll.ts` calls
  `rawSet.jointConfigureMotorModel/Position` per angular axis. Revolute joints (elbows, knees, ankles) use the normal
  API.
- Balance: an upright torque on pelvis and chest scaled by each body's own principal inertia (scaling by the subtree
  made them explode), plus vertical "puppet strings" on pelvis (62 % of weight + spring) and chest (38 %), and a
  horizontal velocity drive. Knocked down = strings and torque off, motors weak; getting up ramps them back.
- Motor targets, control buffering, AI, collisions, match timing and delayed referee cues run on the same fixed clock. A single pending strike can chain into recovery. Hold-to-repeat has no DOM interval.
- See `moves.ts` for wind-up, strike and recovery windows. The jab targets the head, cross the chest, and kick the belly. Damage needs an actual limb contact with relative speed during the striking window. Impulse is split between local twist and whole-body momentum. Airborne attacks take the full reaction. Charged haymakers that miss spin the attacker off balance.
- Hop uses a ground-supported impulse. Flop releases balance and weakens the joints, using equal and opposite impulses at the hips and chest to rotate in flight. A diving torso can score once, based on closing speed. Short pointer flicks transfer bounded release momentum even between physics ticks.
- Run `npm run gameplay` to exercise both fighters at 30, 60 and 120 Hz input sampling, with checks for buffering, momentum, misses, landing, repeated attacks, cancellation and flicks.

## People

`public/models/{aunt,rider,ref}.glb` (when present) are skinned meshes whose bones match `skeleton.ts`. Each frame a
bone's world matrix = its ragdoll part's world transform × inverse(part bind transform) × the bone's bind matrix.
Missing models fall back to stand-in capsules from the same skeleton, so the game always runs. The importer and headless tests use the same floor alignment.

Run `node Tools/commuters.mjs ../TaipeiWalk` with the original Blender exports to regenerate the fighters. It reads MRT body 24 on skeleton 17 and the player on skeleton 16, straightens the elbows, fits the clothes, and preserves the blink and mouth shapes. The internal `tank` and `noodle` slots retain their original move sets.

## Look

- The car comes from TaipeiWalk already lit (vertex colours), so the people get a key light plus soft fills.
- Shadows are contact shadows, not shadow maps: PCF shadow maps turned the whole canvas grey in iPhone Safari and VSM
  drew dotted fringes there.
- Camera: aimed between the two chests (the replayed pose during the replay), sized from the gap between them as the
  camera sees it. Upright phones blend to a wider lens and a lens shift so the fight sits above the pad.

## Sound

`Tools/voices.py` writes `public/audio/*.mp3` and `src/voices.json` (speaker, cue, subtitle and duration) and deletes clips no
longer in its list. Effects are synthesised in `audio.ts`. The mixer requests the playback audio session on a gesture and releases it on mute or background. Pointer-up and touch-end retry an interrupted context. The game bundles the manifest. Five workers fetch common clips before variations and retry a dropped download. The speaker tracks the audio sample clock. A frozen clock triggers a restart, then one automatic mixer rebuild. Web views without a writable AudioSession use a looping silent WAV on Apple mobile devices. Effects are independent of the recording downloads. Verify the hardware Silent switch separately on a real phone.

## Deploy

Cloudflare Pages project `flop-fight` (a Direct Upload project: Cloudflare can't attach a Git repo to one, and a
deleted name comes back with a suffix, so it stays as it is). `.githooks/pre-push` deploys on push: for `main` it
exports the pushed commit to a temp folder, links `node_modules`, runs `npm run check` and `npm run build`, then
`wrangler pages deploy dist`, and stops the push if any step fails. Needs `npx wrangler login` and
`git config core.hooksPath .githooks`. `npm run deploy` uploads the working tree by hand. `public/_headers`
sends `X-Robots-Tag: noindex` and caches hashed assets for a year. The robots file allows social preview clients. Regenerate the favicon and home screen icons with `node Tools/icons.mjs`.
