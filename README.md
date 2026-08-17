# EZ-DIT

EZ-DIT (Electric Zay Defensive Interrupt Trainer) is a lightweight, browser-based Turtle Mode perception and defensive-interruption trainer for non-contact shadowboxing, cobra/reflex bag work, and heavy-bag work. It runs entirely on the device: there is no account, backend, camera access, or cloud database.

Turtle Mode v0.2 adds a structured incoming-threat language while preserving the v0.1 monotonic session clock, anti-rhythm timing, recovery lockout, round-end guard, pause/resume flow, local history, and offline installation.

## Threat vocabulary

Every eligible interruption now produces a structured ground-truth threat event with a stable event ID, schema version, strike family, target level, semantic hand role, round, session-relative time, actual monotonic timestamp, and opponent-state context.

The initial vocabulary is:

- strike families: `jab`, `rearStraight`, and `hook`
- target levels: `head` and `body`
- hand roles: `lead` and `rear` (never hard-coded to left or right)
- opponent states: `read`, `probe`, `pressure`, and `reset`

The event is deliberately only ground truth for the incoming threat. EZ-DIT does not create a response event, claim that a defense was correct or wrong, deduct points, or infer technique. A future sensor or athlete-input layer can reference the threat's stable ID without changing the threat generator.

## Six-sound audio language

Strike family and target level encode different information:

- the short temporal pattern and timbre identify jab, rear straight, or hook;
- the pitch register identifies head (higher) or body (lower).

Each head/body pair uses the same family pattern in a different register. Threat sounds use short sine/triangle voices with conservative gain and soft attack/release envelopes; there is no speech synthesis and no square-wave threat blast. The Advanced / developer settings area includes six individually labelled audition buttons. These buttons are a test aid and do not advance the opponent engine, cue count, timing schedule, or history.

## Opponent and timing architecture

Timing generation and threat selection are separate layers:

1. `timing-core.js` samples the next bounded anti-rhythm interval.
2. The app applies a bounded state/intensity spacing bias without leaving that timing window.
3. The existing rAF-driven state machine waits for the scheduled time.
4. `isCueEligible()` remains the final authority for active-round state, recovery lockout, and the round-end guard.
5. Only after that gate succeeds does `threat-core.js` select one threat and probabilistically transition opponent state.

`READ` and `RESET` favor greater spacing, `PROBE` favors exploratory jab-like threats, and `PRESSURE` favors shorter valid spacing and can remain active after the athlete has had time to reorganize. Every transition remains probabilistic, there are no fixed combinations, and one eligible timing event produces exactly one threat.

The athlete-facing setup emphasizes rounds and four intensity presets: Technical, Standard, Pressure, and High. Each preset maps to a validated timing window, recovery lockout, and opponent-state profile. Exact duration, timing, lockout, cue-mode, and volume controls remain available under Advanced / developer settings for testing and custom sessions.

## Run locally

The project has no build step or package dependencies. Serve the project directory with any static HTTP server; do not open `index.html` directly, because browsers disable service workers on `file://` pages.

For example, with Python installed:

```powershell
python -m http.server 8080
```

Then open <http://localhost:8080>.

## Test

With Node.js 20 or newer installed, run the dependency-free test suite:

```powershell
npm test
```

The suite checks bounded random intervals, anti-rhythm behavior, recovery lockout, the round-end guard, real-timestamp statistics, threat vocabulary and semantic hand roles, probabilistic state validity, deterministic seeded/stub RNG reproduction, selection variety, and validated intensity mappings.

The v0.2 baseline is 25 tests total (15 timing tests plus 10 threat/opponent tests): 25 passed, 0 failed.

## Install and use offline

Visit the app once while online so its service worker can cache the application shell. After the service worker activates, the timer, cues, settings, and local session history work without a network connection. Use the browser's **Install app** or **Add to Home Screen** command when available.

Audio still requires a user gesture in many browsers; starting or resuming a session provides that gesture. Fullscreen and screen wake lock are optional browser capabilities, so the session continues normally when either is unavailable or denied.

The app's visual threat label remains available when audio is disabled or temporarily unavailable. Settings and history stay backward-compatible with v0.1 records; older records simply do not contain v0.2 threat aggregates.

## Deploy

Upload the complete directory to any static host. All application URLs are relative, so deployment works at a domain root or a repository subpath.

- **GitHub Pages:** publish this directory from the repository root (or copy it to `docs/`) and select that folder in Pages settings.
- **Netlify:** drag the directory into Netlify Drop, or deploy the repository with no build command and `.` as the publish directory.
- **Vercel:** import the repository as a static project with no framework preset and `.` as the output directory.

Production PWA features require HTTPS. Static hosts normally provide it automatically; `localhost` is treated as secure for development.

## Project files

```text
index.html                 App shell
styles.css                 Responsive visual design
app.js                     Session state and UI behavior
timing-core.js             Timing/randomization helpers
timing-core.test.mjs        Dependency-free timing tests
threat-core.js             Pure threat selection and opponent-state model
threat-core.test.mjs        Threat vocabulary/state/intensity tests
tests.mjs                   Portable single-process test entry point
package.json                Test command and ES module metadata
manifest.webmanifest       Install metadata
sw.js                      Offline cache and update behavior
icons/                     SVG and raster install icons
tools/generate_icons.py    Reproducible raster icon generator
```

Settings and history are stored only in the current browser's `localStorage`. Clearing site data removes them.

## Known limitations

- EZ-DIT cannot observe the athlete, so it does not recognize responses or grade technique.
- The opponent model is intentionally a small probabilistic foundation, not a visual opponent or tactical simulator.
- Browser automation can verify that all six audio paths dispatch, but perceived comfort, family distinction, high/low relatedness, and recognizability in a real gym still require a human headphone check.
- Audio, wake lock, fullscreen, installation, and storage quotas remain subject to browser/platform policy.
