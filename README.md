# EZ-DIT

EZ-DIT (Electric Zay Defensive Interrupt Trainer) v0.3 is a browser-based, non-contact defensive perception trainer. VOL is an invisible audio opponent: it announces one of twelve punch threats through a permanent sound alphabet, watches only coarse observable movement through the on-device camera, and adapts only when the evidence is clear.

The app is a static progressive web app. It has no account, backend, cloud inference, telemetry, or package-install step.

## Safety and privacy

EZ-DIT is for non-contact practice. Use open space and a stable device position; stop if you feel pain, dizziness, or unsafe. It is not a boxing coach, medical device, safety system, intent detector, or proof that a technique is correct.

- Camera audio is never requested.
- Video and pose landmarks are processed in the browser with the bundled MediaPipe runtime and model.
- The app does not record video, upload frames, or send camera data to a server.
- Tactical fight memory exists only in RAM and resets at the start of every challenge.
- Settings and compact session reports are saved in browser localStorage. Up to 100 recent reports are retained locally.
- Clearing site data removes settings, history, the installed shell, and its local model cache.

The camera layer is intentionally conservative. Missing, low-confidence, ambiguous, or very small movement becomes UNCLEAR rather than a guessed defense.

## Quick start

Use Node.js 20 or newer for tests. Python is the only command used by the included development script.

    npm run dev

Open http://localhost:8080, allow camera access, place the whole body in frame, and wait for the green tracking light. Do not open index.html through file://; service workers and camera permissions require an HTTP secure context. Localhost is treated as secure by current browsers.

For a normal hosted deployment, use HTTPS.

## Training modes

### Rope

Rope is a two-round observable curriculum with no HP, score, multiplier, opponent tactics, feints, or challenge memory. It requires one fixed VOL stance; Mix is not available.

1. COACH systematically covers all twelve codes and every canonical defense option. The code and assigned solution appear before the sound. A clear wrong response is retried and reinforced later; UNCLEAR is neutral.
2. RECOGNITION is sound-first. The code stays hidden until a clear response, and any canonical valid defense is accepted. Clear misses are retried and reinforced.

Both rounds require an organized re-stack before the next rep. Rope produces a readiness report only, and Rope observations never seed a later VOL challenge.

### Amateur, Pro, and Champion

Every challenge starts at 20 HP. Difficulty changes VOL’s decision intent, tactical influence, and possible branch depth—not HP, damage, the configured response window, or attack-lull speed.

- Amateur is mostly single threats with occasional two-strike branches and lighter tactical pressure.
- Pro can build occasional three-strike branches and weighs clear evidence more strongly.
- Champion naturally works through one-to-three-strike branches, with a rare fourth continuation and the strongest response-aware choices.

VOL can use Orthodox, Southpaw, or Mix. Mix holds a stance for multiple interactions and changes only around an internal reset; it does not alternate mechanically. The resolved stance is displayed before the next cue, while the threat identity remains hidden until its real sound time.

Production feints are disabled in v0.3.

## Permanent twelve-sound alphabet

The threat codes are 1H through 6B:

| Number | Strike family | Semantic hand | Damage on a clear miss |
| --- | --- | --- | ---: |
| 1 | Jab | Lead | 1 |
| 2 | Cross / rear straight | Rear | 1 |
| 3 | Lead hook | Lead | 3 |
| 4 | Rear hook | Rear | 3 |
| 5 | Lead uppercut | Lead | 4 |
| 6 | Rear uppercut | Rear | 4 |

H means head and B means body. Temporal shape and timbre encode the number/family. Target level changes only a shared pitch register: head is one octave above body. Cues are centered, short sine/triangle sounds with conservative gain; stereo position never leaks the hand.

Lead and rear are semantic roles resolved from VOL’s visible stance. They are never permanently hard-coded to left and right.

Normal challenge play is sound-first. Optional visual labels and the twelve-button sound lab are developer/accessibility aids, not part of the scored audio test.

## Locked defense map

This is EZ-DIT’s product scoring map, not a claim that one defense is universally correct in boxing.

- 1H accepts an outside slip or parry.
- 2H accepts an outside slip.
- 3H, 4H, 5H, and 6H require a pull with organized recovery.
- Every body code requires the incoming-side elbow tuck/body shield while the opposite hand stays home.

Outside-slip direction and incoming-side body protection resolve from VOL’s current stance and the threat’s lead/rear role. Rope and challenge grading both import the same canonical map from defense-map.js.

## Challenge laws

- Only one threat and one scoring window may be live at a time. A continuation is chosen only after the preceding threat is observed or closed neutrally.
- A correct clear response scores +1, +2, +4, +8, and so on within the same Combo ID.
- A clear wrong response deducts that threat’s damage once, breaks the score chain, and cannot later become correct.
- UNCLEAR changes neither HP nor score, teaches VOL nothing, and breaks the chain.
- A clear held commitment before the cue is anticipation: −1 score, no HP loss, once per hold until stable neutral re-arms it.
- Tracking loss enters Coach Pause immediately. Timer, HP, score, and VOL freeze until stable full-body tracking returns and the countdown completes.
- Bell, Coach Pause, manual pause, backgrounding, or audio cancellation closes unresolved contexts neutrally rather than inventing an outcome.
- Passing requires all scheduled rounds to finish with HP above zero. Reaching zero HP, quitting, or ending early records a fail.

Every generated threat carries one decision intent: TEST, ESTABLISH, BREAK, PRESSURE, RESET, or LURE.

## How VOL learns during one challenge

VOL’s tactical memory is evidence-bound:

- Only clear correct or clear wrong observations enter memory. UNCLEAR and cancellations are ignored.
- Recent observations carry more weight than older ones.
- One repeat is noticed, two make a pattern possible, and three or more make it actionable.
- Recent sequences are devalued to preserve baseline variety.
- Exploitation is followed by a retest instead of endless repetition.
- A miss is evidence, not permission to spam the same threat.

The engine accepts an injectable random source, which makes its pure decision behavior reproducible in tests while production retains variety.

## Camera, fairness, and Coach Pause

The setup gate checks for a stable single-person full-body frame, visible hands/elbows and feet, usable light, and tracking confidence. Both front- and rear-facing cameras can be selected.

MediaPipe Pose Landmarker runs locally in VIDEO mode. pose-adapter.js converts landmarks into normalized geometric signals. vision-core.js then produces coarse observable classes and chassis evidence for the pure scorer. It does not infer mental intent or claim perfect technique.

The vision pipeline also enforces:

- stable acquisition before Start is enabled;
- a one-way first-response lock for each threat;
- neutral UNCLEAR handling for weak or ambiguous evidence;
- a deliberate neutral/re-stack requirement where the curriculum calls for it;
- immediate tracking pause and stable reacquisition after framing loss.

The synthetic camera fixture under Advanced / developer settings exists only for deterministic integration testing. It is not evidence of recognition accuracy and is never saved as the user’s camera preference.

## Architecture

The runtime flow is:

    local camera
        → pose-adapter.js (bundled MediaPipe)
        → vision-core.js (observable evidence)
        → defense-map.js / scoring-core.js
        → report-core.js

VOL’s independent decision flow is:

    timing-core.js eligibility
        → vol-core.js prepare decision and visible stance
        → real cue timestamp and audio-language.js
        → clear observation
        → session-memory.js

Rope uses rope-core.js and the same defense map. chassis-core.js aggregates conservative SLOPPY, SOLID, ADVANCED, or UNCLEAR chassis labels. app.js owns the browser state machine, camera lifecycle, pauses, round transitions, local history, and UI.

The pure modules do not access the DOM and are covered by deterministic Node tests.

## Install and use offline

Visit the hosted app once while online and keep the page open until the service worker has activated. The v0.3 cache is named ez-dit-static-v0.3.0.

The required cache includes the HTML/CSS/JavaScript shell, all core modules, the local Pose Landmarker model, and every bundled MediaPipe WASM variant. This is roughly a 40 MiB first install. Required assets are fail-closed: if any model/runtime file cannot be fetched or stored, the new worker does not activate and a previously working version remains in control. Icons and license documents are optional because they do not affect a training session.

After a successful install/cache, the full camera pipeline and audio trainer work without a network connection. Camera access can still depend on browser/OS permission policy, and private browsing or low storage quota can prevent installation.

To verify:

1. Load the app online and wait for the service worker to become active.
2. Reload once so the active worker controls the page.
3. In browser developer tools, open Application → Cache Storage and confirm ez-dit-static-v0.3.0 contains pose_landmarker_lite.task, vision_bundle.mjs, and the WASM files.
4. Select the developer-tools Offline network setting, or disconnect the device.
5. Reload, turn the camera on, obtain a green full-body gate, audition a cue, and begin Rope or a challenge.

Audio requires a user gesture on many browsers; Start, Resume, and the sound-lab buttons provide one. Fullscreen, orientation lock, and screen wake lock are optional browser capabilities.

## Automated tests

Run:

    npm test

The v0.3 suite covers timing, the permanent audio language, stance-relative defense resolution, tactical memory, seeded VOL decisions, scoring laws, uncertainty and anticipation, vision gates, Rope curriculum behavior, chassis aggregation, and reports.

Current verified result: 124 passed, 0 failed.

Useful syntax checks:

    node --check app.js
    node --check sw.js
    node --check pose-adapter.js
    node --check vision-core.js
    node --check vol-core.js

## Manual acceptance checklist

- Camera: allow permission; verify front/rear selection; frame the full body, hands/elbows, and feet; confirm poor light or lost framing blocks/pauses rather than guessing.
- Rope: confirm COACH exposes code/solution before sound and requires re-stack; confirm RECOGNITION is sound-first and accepts every valid canonical option.
- Challenge: run Amateur, Pro, and Champion; confirm all begin at 20 HP and use the same configured timing; confirm visible Orthodox/Southpaw/Mix stance precedes each cue.
- Scoring: exercise correct, wrong, UNCLEAR, and pre-cue anticipation; confirm only clear evidence changes HP/score/memory.
- Lifecycle: pause during a pending cue, background the page, cross a bell, and force tracking loss; confirm no cancelled threat is punished.
- Reports: finish and quit sessions; confirm pass/fail laws, round reports, chassis summary, misses, uncertainty, and local history.
- Audio: audition all twelve buttons at a comfortable volume; verify number shape remains recognizable and H/B changes register without a stereo hand tell.
- Offline: complete the five-step cache test above and verify the real camera, not only the synthetic fixture.

## Static deployment

Upload the complete repository to any static host. There is no build output directory and no runtime package download.

All app, manifest, icon, model, WASM, and service-worker URLs are relative to the service-worker scope, so deployment is safe at a domain root or repository subpath. Keep start_url, scope, and service-worker registration relative.

The host must:

- use HTTPS outside localhost;
- preserve the repository paths and letter case;
- serve .wasm files as application/wasm;
- serve the .task model as a normal static binary rather than rewriting it to index.html;
- provide enough storage/cache quota for the local runtime and model.

For GitHub Pages, publish the repository root or an unchanged docs copy. For other static hosts, use no build command and publish the directory itself.

## Key files

| File | Responsibility |
| --- | --- |
| index.html, styles.css, app.js | Accessible static UI and browser state machine |
| timing-core.js | Monotonic anti-rhythm scheduling and round guards |
| audio-language.js | Permanent twelve-cue Web Audio vocabulary |
| defense-map.js | Canonical strike definitions and scored defense rules |
| session-memory.js, vol-core.js | Evidence-bound tactical memory and VOL decisions |
| scoring-core.js | Pure challenge lifecycle, damage, score chain, and outcome laws |
| pose-adapter.js, vision-core.js | Local MediaPipe adapter and conservative observable classification |
| rope-core.js | Two-round curriculum and reinforcement rules |
| chassis-core.js | Coarse organization evidence |
| report-core.js | Approved compact round/challenge reports |
| sw.js, manifest.webmanifest | Installable, subpath-safe offline shell |
| vendor/mediapipe | Local Tasks Vision runtime, WASM variants, pose model, and notices |
| tests.mjs and *.test.mjs | Dependency-free deterministic test suite |

threat-core.js remains in the static package for backward compatibility with the v0.2 structured-threat tests and records; v0.3 challenge selection is owned by vol-core.js.

## Known limitations

- Single-person 2D pose estimation is sensitive to lighting, occlusion, camera angle, distance, clothing, and device performance.
- Observable classes and chassis labels are coarse heuristics, not biomechanical assessment or coaching judgment.
- Camera permissions and offline camera availability vary by browser and operating system.
- The first offline install is large; storage pressure or private mode can reject it.
- There is no account, sync, remote backup, microphone input, wearable integration, or cloud analysis.
- Production feints are not enabled.
- Sound recognizability, comfort, and real-room camera behavior still require human testing on each target device.

## Third-party assets

The locally bundled MediaPipe Tasks Vision runtime and Pose Landmarker asset are distributed with the included Apache 2.0 license, notice, package metadata, and upstream README under vendor/mediapipe. Keep that directory intact when redistributing the app.
