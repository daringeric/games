# Light Speed Tycoon

A fun-first city-builder/tycoon where you build and run a fiber ISP in a town that grows on its own. Design: [`docs/light-speed-tycoon/DESIGN.md`](../docs/light-speed-tycoon/DESIGN.md).

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
npm run check      # typecheck + unit tests + production build
npm run e2e        # Playwright smoke tests against the production build
```

A first launch (no saved game) opens the start screen: company name, difficulty (starting cash, and whose it is) and town. Pages with `?debug=1` (every e2e test) skip it and start a Seed-round game at once unless the URL also has `?start=1`; the menu's New game always shows it. `?seed=N` plays that town in an autosave of its own.

The how-to-play guide opens by itself the first time (`lst:guide` in localStorage remembers it), never on a `?debug=1` page unless the URL also has `?guide=1`. Its pictures are photographs of the game: `scripts/guide-pictures.mjs` and `scripts/guide-pictures.py` retake them.

## Layout

```
src/
  sim/          pure TypeScript simulation — no DOM, no three.js
    types.ts      shared data model (the contract between modules)
    balance.ts    tunable numbers
    rng.ts        seeded PRNG
    calendar.ts   day <-> date
    citygen.ts    procedural town
    streets.ts    street-graph queries (paths, picking)
    network.ts    cable/cabinet/splitter/OLT orders, build pipeline, service (what's lit)
    coverage.ts   cabinet reach and the placement preview
    sales.ts      subscribers: signups, installs, ports, billing accruals, churn, pricing
    customers.ts  switching by deal value, awareness, why homes haven't switched, happiness, and the growth
                  levers (neighborhood campaigns, support level, referral credits) with their forecasts
    marketing.ts  the marketing mix: five channels, the town's hidden taste, monthly results, wear, credit, the report
    autoMarketing.ts  Belle running the marketing: how much of the budget is worth spending, on what, and area pushes
    finance.ts    ledger, monthly close, insolvency
    region.ts     several towns in one game: the one in view, and running code in any other
    towns.ts      the neighbors, what opening one takes, and how each town is doing
    overhead.ts   overhead that scales with the company: base, per customer (with the support level), per unit of plant
    debt.ts       credit line, term loans, underwriting, pricing, covenants, default,
                  the frozen-line sweep and loan acceleration
    weather.ts    storms, dig-ins, span outages and repairs (with a two-year record), storm exposure
    reliability.ts  how each street and area holds up, and which overhead cable is worth burying
    terrain.ts    the grove field the map's trees are drawn from (wooded streets are storm-exposed)
    incumbent.ts  the incumbent cable company's local promos
    rivals.ts     the competition over ten years: cable's prices, speeds, bundles and outages, wireless and satellite,
                  and who every home chose
    advisor.ts    the month-end briefing and the advisor's ranked suggestions, snoozes and repeats
    company.ts    the player's company: name rules, suggested names, difficulty levels
    buyout.ts     selling the company: what a buyer wants, what every town is worth, the market
    investor.ts, raising.ts  who else owns the company, how a sale is shared, and what they want for more money
    paying.ts     the three ways to pay for the next town: cash, a bank loan, an investor
    metrics.ts    cost-per-passing bands and report KPIs
    milestones.ts scorecard milestones
    notices.ts    player-facing notices raised by the sim
    game.ts       newGame / applyCommand / tick
    save.ts       serialize / deserialize, v1 -> v2 -> v3 -> v4 migration (v4 extended in place in rounds 4b and 4c/4d and for the marketing mix)
    testing/      fixtures for unit tests (incl. frozen schemaVersion 1, 2 and 3 saves)
    tuning/       headless bots + balance targets (TUNE_REPORT=1 prints per-seed numbers)
  render/       the 3D map (three.js): reads game state, draws it
    mapView.ts    the canvas, lights, shadows and picture quality; draws only when something changed
    scene.ts      the layers below, kept in step with the game state, and what is under the pointer
    camera.ts     the bird's-eye view: pan, zoom, turn, glide, follow; screen <-> ground
    kit.ts        the Toy Town models from assets3d/, melted into one mesh each
    pool.ts       draws many copies of a model at once (houses, trees, poles)
    standins.ts   simple far-away versions of the models
    cityLayer.ts  ground, streets, cost and storm-exposure overlays
    parcelLayer.ts, buildings.ts, treeLayer.ts   what stands on the lots
    plant.ts, cables.ts, networkLayer.ts         poles, buried conduit, cable and cabinets
    crewLayer.ts  the crews and the progress of what they build
    pins.ts       the map symbols (overhead, underground, cabinet, waiting on a permit, down)
    overlay.ts    tool previews
    theme.ts      colors and sizes
  ui/           HTML/CSS HUD, tools, input, zoom stops (viewControls), watching a crew (jobWatch), storage, sharing a sale (shareSale);
                suggestions.ts is what the seven characters say, alertTray.ts their faces under the top bar;
                construction.ts and constructionPanel.ts are the Construction window: jobs, repairs, what to bury;
                competition.ts and competitionPanel.ts are the Competition window, providers.ts the map of who homes chose;
                book.ts and book.css are the layout for an open folding phone (map on one half, a window on the other),
                screen.ts the measured size of the page;
                updates.ts and install.ts are the game as an app: new versions, and putting it on the device
  assets/       the logo banner (start screen, menu), imported so it gets a hashed /assets URL
  main.ts       bootstrap
assets3d/       the Toy Town models (code, no files to load); see its README
public/         favicon, app icons, web manifest and the link-preview image (served as is)
scripts/        logo-assets.py: makes src/assets and the public images from docs/light-speed-tycoon/logo.webp
offline/        the service worker (worker.js) and the build step that writes it to dist/sw.js with the list of files to keep
e2e/            Playwright tests
```

The logo files are generated, never edited by hand: `python3 scripts/logo-assets.py [source.webp]` (Pillow and NumPy) rewrites them all and prints the backdrop gradient that `theme.ts` `ui.logoBackdrop` must match.

## Getting around the map

| | Mouse and keyboard | Touch |
|---|---|---|
| Move | drag with Inspect; Space+drag, middle or right drag with any tool | drag with one finger or two |
| Zoom | wheel, `+` `-`, or the Town / Street / Crew buttons | pinch, or the buttons |
| Turn | Shift+drag, `[` `]`, the arrows beside the compass; `N` faces north | twist two fingers |
| Watch a crew | click "in progress" in the top bar, or a symbol on the map; `Esc` stops | tap the same |

Watching a crew slows the clock to about 15 seconds a street block; leaving gives the old speed back.

Aerial poles stand on the south and east curbs, buried cable runs along the north and west ones. Each job has a symbol: a circle is overhead, a square is underground, a hexagon is a cabinet. Its amber ring fills as the crew works; a dashed grey one with a clipboard is waiting on its permit; red with a bolt is out of service.

`?gfx=0`, `1` or `2` holds the picture quality at one step (0: shadows and everything) instead of letting the device's speed decide.

## Architecture rules

- **The sim is pure.** Nothing under `src/sim` touches the DOM, three.js, timers, `Math.random()` or `Date`. Randomness comes from `Rng` streams whose state lives in `GameState`, so a seed plus a command log replays a game exactly.
- **All player actions are `Command`s** sent through `applyCommand`. The UI never mutates `GameState` directly.
- **`GameState` is plain JSON data.** No classes, `Map`s or `Set`s in saved state. Derived data (`ServiceSnapshot`) is recomputed and memoized on `network.version`.
- **Units:** feet, whole dollars, days. Day 0 is Jan 1, 2027. Interest rates are whole basis points (725 = 7.25% a year).
- **IDs:** nodes, segments and parcels have `id === index`. Spans and cabinets draw from `state.nextId`; term loans from `state.debt.nextLoanId`.
- **Render reads, never writes.** Renderers take state and draw it. Input handlers turn pointer events into `Command`s.
- **Deterministic math.** The sim uses arithmetic and `Math.sqrt` only (no `Math.pow`/`log`/`exp`/trig, no `**`), so a seed and a command log replay identically on every engine. `src/sim/purity.test.ts` scans the sim sources for this and the purity rule above.
- **Balance is symbolic.** Tests reference `balance.ts` constants (or quote results), never literal dollar amounts, so tuning never breaks them.
