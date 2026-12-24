# 博愛座大亂鬥 · Flop Fight

**[▶ Board the train: flop-fight.pages.dev](https://flop-fight.pages.dev/)**

![The commuter lands a flying kick while the priority-seat auntie answers with a punch and a 茄芷袋](public/og.jpg)

One priority seat. Two people who are sure it's theirs. On the Taipei MRT you're supposed to settle this with a polite
cough and a long stare. This game settles it with active ragdoll physics.

博愛座阿姨, the priority-seat auntie, hits hard and carries a red, white and blue 茄芷袋 that has seen things. 捷運乘客,
the commuter, is fast, springy and a little too confident. Play either one, or sit back and let them argue forever.
Whoever falls bounces off the seats, the doors, the grab poles and the ceiling. Both of them and the car itself came
over from the game 《[台北車站](https://taipei-main-station.pages.dev/)》, where they were only arguing.

## How to fight

Left thumb: the joystick. Right thumb: the six-button pad. Or use a keyboard, like a civilised commuter.

| Move | Key | What it does |
| --- | --- | --- |
| 刺拳 Jab | J | A quick left. |
| 直拳 Cross | I | A right to the body. |
| 飛踢 Flying kick | K | Left foot, right foot, left foot. |
| 甩袋 Bag swing | B | Swing the bag up close. It only counts if the bag actually hits them. |
| 交袋 Hand it over | V | "不好意思，幫我拿一下。" A seated passenger holds your bag. Press again to take it back. |
| 神踹 Holy kick | K after a handoff | Knee up, boot out. The passenger then throws your bag back, because they want this over too. |
| Jump | W, ↑, U or Space | Hop the way you're moving, or bounce up off the floor. |
| 裝死 Play dead | S, ↓ or O | Flop forward or roll in mid-air. Hold to stay limp. A real strategy. |
| 重拳 Haymaker | L | Thrown once the yellow meter is full. Missing it is also very entertaining. |

Move with ← → or A D. Hold an attack to keep throwing it. Enter skips the count or the replay, and starts a rematch.
Esc goes back to watching.

You don't have to fight to get involved: grab anyone by an arm or a leg, swipe and let go to throw them. Drag empty
space to look around, and double-tap to reset the view. Try throwing the referee at the red emergency button and see
who stops first.

## House rules

- If both fighters go down together, the referee gives them one count.
- After your first knockdown you can get up with 45 HP back.
- If both of them hit the floor a second time together, it's a draw. Nobody gets the win, and nobody gets the seat.
- Tap a fighter or the speaker to turn the sound on. Every line is voiced, with Traditional Chinese subtitles. Hit
  「再打一場」 (rematch) and the commuter waits for the last line to finish, then snaps back in English.
- The ♪ button toggles the original soundtrack 《下一站，換你坐》 ("Next stop, your turn to sit"). It gets quieter
  whenever someone talks or the referee counts.

## Run it

```sh
npm ci
npm run dev       # http://127.0.0.1:5186
npm run check     # types, the car's colliders, both fighters' controls, and a 150-second simulated brawl
npm run build
npm run preview   # http://127.0.0.1:5187
```

`node Tools/track.mjs` rebuilds the soundtrack from the built-in synths (needs FFmpeg).
`node Tools/car.mjs ../TaipeiWalk` and `node Tools/commuters.mjs ../TaipeiWalk --seats` re-export the car and the
two fighters from the 《台北車站》 project, which isn't in this repo.

## Deploys itself

Pushing `main` is the deploy button. A pre-push hook ([`.githooks/pre-push`](.githooks/pre-push)) takes the exact
commit you're pushing, runs `npm run check` and `npm run build`, and uploads it to the Cloudflare Pages project
`flop-fight` with wrangler. Only then does the push go out. If the check fails, nothing ships and nothing is pushed:
GitHub and [flop-fight.pages.dev](https://flop-fight.pages.dev/) never disagree, like two passengers who finally
agreed on the seat.

Set it up once per clone: `npx wrangler login`, then `git config core.hooksPath .githooks`. To push without deploying:
`FLOP_SKIP_DEPLOY=1 git push`. The site stays out of search results (`noindex`), but link previews still work in
chat apps.

More: [development notes](docs/DEVELOPMENT.md) · [asset sources](docs/ASSETS.md) · [credits](public/credits.html) ·
[licences](public/licenses.txt)

*No aunties were harmed in the making of this game. Please give up your seat.*
