# skand website

## Updating the /play/ game (VG World · 梵高世界)

`https://skandstudio.com/play/` serves **梵高世界 · Starry Wanderer**.

| What | Where |
| --- | --- |
| Game source (edit this) | `scripts/vgworld/vgworld.html` (+ design notes `vgworld.md`) |
| Generated page (do not edit by hand) | `play/index.html` |
| Self-hosted three.js r187 | `play/vendor/three/` |
| Self-hosted Noto Serif/Sans SC fonts | `play/vendor/fonts/` |
| Source -> page sync script | `scripts/sync-play.sh` (`npm run build:play`) |

`scripts/sync-play.sh` stamps every build with a timestamp/hash version. It writes
`play/version.txt`, adds `<meta name="vg-build">` to `play/index.html`, appends `?v=`
to local fonts/three.js, and updates the homepage `/play/?v=...` link so WeChat does
not keep serving an old cached page.

`scripts/sync-play.sh` copies the source to `play/index.html`. three.js is imported
from `/play/vendor/three/` in the source. The script rewrites the Feishu font CDN to
`/play/vendor/fonts/`, rewrites a leftover jsDelivr three.js URL if one comes back,
then adds the site favicon. It warns if a CDN URL could not be rewritten.

### Workflow

```bash
# 1. edit the game
$EDITOR scripts/vgworld/vgworld.html

# 2. regenerate /play/ and preview locally
npm run build:play
python3 -m http.server 8766    # open http://localhost:8766/play/

# 3. commit + push (game source and generated page together)
git add scripts/vgworld play index.html
git commit -m "vgworld: ..."
git push origin main

# 4. deploy only the game (play/ + homepage; keeps a backup, deletes nothing)
npm run deploy:play

# or the whole site, see "Deploying the whole site" below
./scripts/deploy.sh
```

### Notes

- Player progress is saved in the browser (`localStorage` key `vg_save_v1`).
  If a change makes old saves incompatible, bump the key / `v` field in the
  save module (search `vg_save_v1`) instead of breaking existing players.
- Debug URLs such as `/play/#auto&paint=all` or `#at=x,z,yaw,pitch` never read
  or write the save.
- The old SKAND BRAWLER game source is kept in `scripts/skand-brawler/`
  (`npm run build:brawler` writes to `play/` and would overwrite VG World).
- `scripts/vgworld/` and `scripts/skand-brawler/` are excluded from the server
  upload; only `play/` is published.

## The B-side

`https://skandstudio.com/b-side.html` lets a visitor cut their own record: they steer
a diamond for 49 seconds, and that gesture becomes the music, the groove, the title
and a link they can send. It has no server side and no build step.

| What | Where |
| --- | --- |
| Page and styles | `b-side.html` |
| Scenes, input, camera, saving and sharing | `scripts/bside-record/main.js` |
| Song, spiral and link format (no DOM, audio or WebGL) | `scripts/bside-record/score.js` |
| Sound, live and rendered | `scripts/bside-record/synth.js` |
| Playback and scratching | `scripts/bside-record/turntable.js` |
| 3D scene and shaders | `scripts/bside-record/world.js`, `shaders.js` |
| Saved cover image | `scripts/bside-record/cover.js` |
| All wording, English and Chinese | `scripts/bside-record/copy.js` |
| three.js, shared with the game | `play/vendor/three/` |
| The earlier toys: Gather, Squeeze, Squish | `b-side-toys.html`, `scripts/bside/` |

### Publishing a change

The server lets browsers keep `.js` files for 30 days, so an edited module needs a new
address. Raise `?v=` everywhere at once; mixed numbers load the same module twice.

```bash
# 2 is the new number
perl -pi -e 's/\.js\?v=\d+/.js?v=2/g' b-side.html scripts/bside-record/*.js
```

`b-side.html` itself is not cached this way. For a big change, also raise
`b-side.html?v=` in `index.html` (two places) so WeChat does not reopen an old copy.
three.js is imported without a `?v=`; add one if you upgrade it.

### Notes

- A record is stored as `1.<minutes>.<576 characters>`, in `?r=` links and in
  `localStorage` key `skand-bside-record`. The leading `1` is the format version.
  If the format changes, use `2` and keep reading `1`, or links already sent will break.
- Sound and groove are recomputed from that code on every visit. Changing the music in
  `score.js` or `synth.js` therefore also changes records people have already sent.
- `b-side.html#debug` adds `window.__bside`. During a cut, `__bside.jump(12)` skips to
  bar 12 of 18.

## Deploying the whole site

`./scripts/deploy.sh` rebuilds `/play/`, uploads the site and smoke-tests the homepage
and the game. It does not test the B-side, and it keeps no backup.

- It deletes server files that are missing here, except paths on its `--exclude` list.
  Those are neither uploaded nor deleted, so an old copy already on the server stays
  public until someone removes it by hand.
- Every run gives the game a new version number. Commit `play/` and `index.html`
  afterwards so the repo matches the live site.
- To type the server password only once, open a shared connection first (user and host
  are at the top of the script):

```bash
ssh -o ControlMaster=yes -o ControlPath=~/.ssh/skand-deploy -o ControlPersist=30m -fN user@host
SSH_OPTS="-o ControlPath=$HOME/.ssh/skand-deploy" ./scripts/deploy.sh
```
