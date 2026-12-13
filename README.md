# Smash VOD Hit Review

A browser app for reviewing Super Smash Bros. Ultimate match videos. Open a recording and the app reads the damage percent counters frame by frame, then builds:

- a list of every hit and stock loss, with timestamps you can click to jump to
- a timeline with a tick for each hit
- match stats per player: hits landed, damage dealt and taken, percent per hit, KOs, hits per KO, and trades

It also has frame-by-frame stepping, 0.25× and 0.5× playback, hit-to-hit skipping, and a box on each hit to tag which move it was.

Everything runs in your browser. The video is never uploaded anywhere.

## Using it

Open the GitHub Pages link for this repo, or serve the folder with any static file server. Click **Open video**, choose a match recording, and keep the tab visible while it scans. A scan takes roughly as long as the video.

### If the HUD is somewhere else

The app first looks for the percent counters where they sit in a normal full-screen recording, scaled to your video's size, so 720p and 1080p captures work without any setup. If it can't find them (for example, the game is shown smaller inside a stream layout), it opens **Set HUD position**:

1. Use the ← 1s / 1s → buttons to find a frame where both percents are visible and not flashing.
2. Drag a rough box around each player's percent number, including the % sign. The box snaps to the digits and shows the number it reads.
3. Click **Scan with these positions**.

The app remembers the position for the next video of the same size. You can open **Set HUD position** any time to check or change it.

### Drawing on the video

Click **Draw** to open the drawing toolbar (the video pauses). Tools, with their keys:

| Tool | Key | |
| --- | --- | --- |
| Select | V | click a shape to select it, drag to move, Delete to remove; picking a color recolors it |
| Pen | P | freehand |
| Laser | K | a glowing trail that fades on its own and isn't saved |
| Rectangle, Diamond, Circle | R, D, O | drag to size |
| Arrow, Line | A, L | drag from start to end |
| Text | T | click, type, Enter (Shift+Enter for a new line) |
| Eraser | E | click or swipe over shapes |

Ctrl+Z undoes, **Clear frame** removes everything on the current frame, and Esc or **Done** closes the toolbar.

Drawings belong to the frame they were drawn on. They show whenever you're paused on that frame, and during playback they appear for about a second as the video passes that moment. Each drawn moment gets a yellow dot on the timeline; click it to jump there. Drawings are saved with the video's scan in your browser.

### Exporting a highlight video

**Export clips** (next to Copy my tags) makes one video of every hit by the player you pick, or by both. Each clip runs from a few seconds before the hit to a little after (2 s and 1 s by default). Clips that overlap are merged so combos play through once, and each clip can carry a label like "Ike hits Sora 24.2% → 28.5%". The video is recorded in real time with sound, so a 2-minute reel takes about 2 minutes; keep the tab in front. It saves as MP4 in recent Chrome and Edge, otherwise WebM.

### Characters

Characters are recognized from their HUD portrait. The app knows Sora and Kazuya out of the box. For any other character, type the name once in the player box and the app remembers that portrait in your browser for future scans.

Scans, player names and move tags are saved in your browser's local storage, so they stay in that browser only.

## Limits

- Built for 1v1 matches with the standard Ultimate HUD. Any resolution or HUD position works, but team battles, or overlays that cover the counters, won't read correctly. Very small HUDs (well under 720p size) read less reliably.
- A "hit" is a visible step in the percent counter. Several hits hidden by the damage flash count as one, so hit counts run low. Damage totals are exact.
- Hits are detected when the percent changes, roughly 16–27 frames after the hit lands. The "Detection delay" setting shifts the timestamps back.
- If the computer drops frames during the scan, a few small hits can merge.

## How it works

The scripts load in this order (see the bottom of `index.html`). Each one starts with a comment explaining what it does.

**Reading the video**

| File | What it does |
| --- | --- |
| `js/scanner.js` | Reads one percent counter: finds digit shapes by their dark outline and matches each against trained digit shapes |
| `js/portraits.js` | Fingerprints a HUD portrait and recognizes the character |
| `js/hud.js` | Where the counters are: the standard layout, snapping a drawn box to the digits, and checking a layout before a scan |
| `js/timeline.js` | Turns per-frame readings into hits, stock losses and the game end, repairing misread digits |

**The page**

| File | What it does |
| --- | --- |
| `js/storage.js` | Saved scans, move tags, named portraits and the last HUD position, in the browser's local storage |
| `js/review.js` | Shows a match: hit list, timeline, stats and playback |
| `js/scan.js` | Scans a whole video, showing hits as they're found |
| `js/drawing.js` | Drawing on the video: tools, toolbar, drawings tied to frames, laser |
| `js/export.js` | Export clips: picks the moments around each hit and records them into one video |
| `js/hud-setup.js` | The "Set HUD position" screen |
| `js/main.js` | Connects the buttons and keyboard shortcuts, and starts the app |

**Data and tools**

| Path | What it is |
| --- | --- |
| `js/data/` | Trained digit shapes, built-in portraits, and move names from the frame data sheet |
| `tools/python/` | The original Python reader and the scripts used to train the digit shapes (OpenCV, Tesseract) |

There is no build step. Any static file host works.

## Hosting on GitHub Pages

In the repo, go to **Settings → Pages**, set the source to **Deploy from a branch**, and pick `main` with the `/ (root)` folder. The app is then served at `https://<username>.github.io/<repo>/`.

## Credits

Move names come from the community [Super Smash Bros. Ultimate frame data sheet](https://docs.google.com/spreadsheets/d/16fmsoqDoQaR1eteVk2uuzIH2DB4iQHVrqiG8VRbRA7Q/), which its author offers free to use.
