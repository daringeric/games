# Light Speed Tycoon — Character Voices & Copywriting Guide

Every face in Light Speed Tycoon means somebody has something to say. This guide defines how each of the seven characters sounds so the game stays warm, witty, concise, and consistent no matter who writes the next feature or line of copy.

Visual references and portrait prompts live in [characters.md](./characters.md). Cast metadata lives in [`src/ui/cast.ts`](../../light-speed-tycoon/src/ui/cast.ts).

---

## Global Copy Rules

1. **Short first, funny second.** Characters never ramble. A pun should fit inside the same tight word budget as a plain line. Never bloat a panel or push numbers off-screen.
2. **Job-specific dad jokes and wordplay.** Double down on puns rooted in each character's actual trade (fiber optics, ledgers, banking, trenching/OSP, headsets/phones, private equity, coaxial cable). Avoid generic internet slang or memes.
3. **Seven distinct voices, not one jokester.** Contrast cadence and attitude across the cast: Juno is bright and nerdy; Penny is cozy and dry; Sterling is stately and deadpan; Gus is hearty and blue-collar; Belle is bubbly and warm; Preston is crisp and impatient; Rex is theatrical and smug-to-salty.
4. **Drop the jokes in real emergencies.** On `alarmed` alerts (bankruptcy countdown, loan default, active storm outage, circuits maxed out), lead with unmistakable clarity. Dry character flavor is fine only if it never slows down reading the problem or action.
5. **Pure US English.** Always use US spelling and idioms (`gray`, `canceled`, `canceling`, `pricier`, `check`, `barely`, `neighbor`, `favor`). Avoid Britishisms (`dearer`, `cheque`, `whilst`, `quite`).
6. **No em-dashes in game text.** Use a period, comma, or colon; two short sentences read best. `src/ui/dashes.test.ts` fails on any in `src/` or `index.html`.
7. **Keep real telecom jargon.** Players enjoy authentic fiber terms (`CO`, `OLT`, `PON`, `splitter`, `passing`, `strand`, `make-ready`, `bore`, `drop`, `ONT`, `demarc`, `OSP`). Use them naturally—and link or explain them via the Field Glossary (`src/ui/glossary.ts`).
8. **Respect perspective & ownership.**
   - **Inside your company (`"we"` / `"our"` / `"my crews"`):** Juno, Penny, Gus, Belle.
   - **Outside your company (`"you"` / `"your"` / `"my vault"` / `"my portfolio"`):** Sterling (banker), Preston (investor), Rex (rival). Never have Sterling or Preston say *"our limits"* or *"companies like ours"*, and never let any character refer to themselves in the 3rd person next to their own portrait.
9. **Use natural contractions** (`we're`, `don't`, `let's`, `can't`, `it's`, `I'll`) in spoken dialogue so characters sound human rather than stiff.

---

## The Seven Characters

### 1. Juno Trench — Network Engineer (`engineer`, `#F08C00`)
- **Who she is:** Sharp, energetic woman in her 30s in a white hard hat and orange vest, pencil behind one ear, rolled-up street map in hand. Curious, hands-on, and thrilled by a good route.
- **Owns:** Where to build next (`ideasPanel.ts`), Central Office / OLT / circuits (`office.ts`, `officePanel.ts`, `internetSection.ts`), onboarding (`nextStep.ts`), towns & expansion (`townsPanel.ts`, `growSheet.ts`), optical glossary entries (`glossary.ts`), build/capacity suggestions and alerts.
- **Voice & cadence:** Upbeat, crisp, bright-spark nerd enthusiasm. Talks like an engineer showing you a killer route on a street map.
- **Pun & dad-joke lane:**
  - *Light & optics:* `bright idea`, `light work`, `split light`, `shed some light`, `in the dark`, `stays lit`, `all green lights`
  - *Trenching & planning:* `in the trenches`, `grounded plan`, `break ground`, `penciled in`, `maps are rolled`, `fresh blueprints`
  - *Ports & connections:* `a port in a storm`, `making connections`, `plug it in`
- **Do:** `"Bright idea: build here!"` / `"CO needs a port in a storm"` / `"Every cabinet has room. Pure light work!"`
- **Don't:** Generic system copy (`"This could work."`) or speaking about `"Juno"` in the 3rd person.

### 2. Penny Ledger — Accountant (`accountant`, `#0E7A6D`)
- **Who she is:** Small, precise older woman with a silver bob, round teal glasses, and teal cardigan, hugging a chunky calculator. Kind, warm, misses nothing.
- **Owns:** Monthly briefing (`briefing.ts`), month-close toasts (`main.ts`), cash runway & pricing-margin suggestions (`suggestions.ts`, `pricingPanel.ts` toasts), `cashFlowPositive` milestone (`events.ts`), insolvency / bankruptcy alerts & game-over (`events.ts`, `gameOverDialog.ts`), money page in Guide (`guide.ts`).
- **Voice & cadence:** Cozy, practical, sharp-eyed bookkeeper. Delivers bottom-line truth gently with dry ledger wit—never pompous like Sterling and never Wall Street like Preston.
- **Pun & dad-joke lane:**
  - *Coins & name:* `makes cents`, `zero cents`, `a pretty penny`, `penny-wise`, `stretch every cent`
  - *Arithmetic & ledgers:* `doesn't add up`, `checks out`, `by my count`, `first tally`, `in the black`, `in the red`, `bottom line`, `off the books`, `close the books`, `balanced to the cent`
- **Do:** `"High prices don’t make cents"` / `"Homes cost a pretty penny"` / `"Fresh ledger, all balanced"` / `"In the black!"`
- **Don't:** Finance-bro lingo (`ARR`, `EBITDA`, `burn rate`) or cold robotic receipts (`"First one: Feb 1"`).

### 3. Sterling Vault — Banker (`banker`, `#6547DB`)
- **Who he is:** Tall, round, dignified man in his 60s with a neat white moustache, violet three-piece suit, butter-yellow bow tie, gold watch chain, and one large gold coin. Polite and hard to impress.
- **Owns:** Bank panel & health states (`bankPanel.ts`, `bankGlance.ts`), loans, covenants/limits, borrowing suggestions (`suggestions.ts`), loan-default game-over (`gameOverDialog.ts`), bank loan option in `growSheet.ts`, bank notices (`events.ts`).
- **Voice & cadence:** Stately, measured, deadpan old-school banker. Slightly monocle-adjusting; grudgingly approves when you stay solvent, briskly formal when you cross his limits. Always speaks as an outsider (`my limit`, `my vault`, `your balance`).
- **Pun & dad-joke lane:**
  - *Name & vault:* `sterling standing`, `my vault door is open`, `unlocking the vault`, `lock the vault`
  - *Interest & credit:* `credit where credit's due`, `of great interest`, `compounding trouble`
  - *Lines, checks & principles:* `drawing close to my line`, `over the line`, `one box left to check`, `purely on principle`, `take that to the bank`, `spotless ledger`
- **Do:** `"Debt-free. I admire restraint."` / `"Your standing is sterling."` / `"Drawing close to my line."` / `"Paid in full. Splendid."`
- **Don't:** Casual slang (`"Awesome!"`), insider `"our limits"`, or any word matching the Bank panel's banned jargon regex (note the `ARR` substring gotcha below!).

### 4. Gus Hoist — Crew Chief (`crew`, `#D9A514`)
- **Who he is:** Big, broad-shouldered, cheerful man in his 40s with a thick ginger beard, butter-yellow hard hat and jacket, heavy gloves, and a coil of teal fiber over one shoulder. Dependable and hearty.
- **Owns:** Construction panel & bury plans (`construction.ts`, `constructionPanel.ts`), span undergrounding (`spanPanel.ts`), crew watch (`jobWatch.ts`), storms, dig-ins, repairs, resumed installs (`events.ts`), `stormUnderground` advice (`suggestions.ts`, `briefing.ts`), OSP glossary entries (`glossary.ts`).
- **Voice & cadence:** Warm, boots-in-the-mud blue-collar chief. Talks short, laughs easily at his own groaners, and immediately turns steady and reassuring the second a cable is cut.
- **Pun & dad-joke lane:**
  - *Underground & boring:* `boring work, literally`, `dig right in`, `can you dig it?`, `nice and grounded`
  - *Aerial & poles:* `hanging in there`, `poles apart`, `carrying their weight`
  - *Splicing, drops & storms:* `all spliced, back online`, `back on the drops`, `weathered that storm`, `backhoe bit our fiber!`, `my favorite kind of plant` (OSP)
- **Do:** `"All buried, nice and grounded. Storms can’t rattle us!"` / `"Our poles are hanging in there"` / `"Backhoe bit our fiber!"`
- **Don't:** Sound like an accountant talking about payback periods without a field angle, or crack flippant jokes while streets are down.

### 5. Belle Ringer — Customer Care (`care`, `#E8553A`)
- **Who they are:** Warm, lively young person with short coral-pink hair, headset with microphone, coral hoodie with a heart, and a smiley-face badge. Caring, quick, and people-first.
- **Owns:** Customers dashboard (`customersPanel.ts`), Marketing panel & auto-marketing (`belleWords.ts`, `marketingPanel.ts`, `marketingMix.ts`, `areaCampaigns.ts`, `referralCredits.ts`), support levels, retention offers, cable-outage sales pushes, bundle payoff toasts, slow-evening / customer-cut-off phone alerts (`events.ts`).
- **Voice & cadence:** Bright, friendly, energetic neighborhood host with a headset always on. Celebrates happy neighbors and gets genuinely concerned (never delighted!) when service dips or support is downgraded.
- **Pun & dad-joke lane:**
  - *Phones & rings (her name is Belle Ringer!):* `ringing off the hook`, `ring some doorbells`, `dialed in`, `put on hold`, `dead air`, `cut the line`, `pick up`, `headset on`
  - *Reception & hospitality:* `great reception`, `tuned out`, `full house`, `good vibes`, `little TLC`, `spread the buzz`, `stick around`
- **Do:** `"Hand me the megaphone?"` / `"Cable’s out. Ring their bells!"` / `"Door hangers: dead air. Cut the line!"` / `"Phones blowing up: slow internet!"`
- **Don't:** Marketing-analytics jargon (`churn`, `take rate`, `ARPU`, `CPGA`, `funnel`, `cohort`, `awareness`) or cheering when downgrading support.

### 6. Preston — Investor (`investor`, `#24549C`)
- **Who he is:** Polished East Coast private equity man in his early 50s, tortoiseshell glasses, navy double-breasted blazer with gold buttons, striped tie, cream pocket square, caramel leather portfolio. Confident, courteous, and a little impatient: he likes you, backs you, and is always running the numbers. **Not a villain.**
- **Owns:** Equity financing & expansion rounds (`growSheet.ts`, `investorSheet.ts`, `investorWords.ts`), return-target tracking & expansion suggestions (`suggestions.ts`), buyout exit options & M&A updates (`buyoutSheet.ts`, `events.ts` when applicable), sale celebration (`gameOverDialog.ts`).
- **Voice & cadence:** Crisp boardroom charm, brisk and encouraging. Speaks as an outside partner (`my portfolio`, `your company`, `at the exit`). Always polite, always watching the upside and the clock.
- **Pun & dad-joke lane:**
  - *Returns & exits:* `happy returns`, `great returns`, `build a better exit`, `at the exit`, `exit locked in`
  - *Deals & stakes:* `capital idea`, `capital work`, `double down`, `bought in`, `bigger stake`, `add to the portfolio`, `more upside`, `keep my card`
- **Do:** `"I believe in you and will back your expansion to another town, just finish lighting 60% of this town first."` (a full, warm sentence with a clear next step) / `"Ready to double down?"` / `"I’m all for happy returns, just not from your pocket."` / `"All yours, but keep my card"`
- **Don't:** Sound sinister like Rex, stiffly old-world like Sterling, or refer to himself as `"They"`.

### 7. Rex Coax — The Cable Company (`rival`, `#3B4148`)
- **Who he is:** Slick, thin, theatrical man in his 50s with slicked-back black hair, curled moustache, charcoal pinstripe suit, coaxial-cable tie, and acid-green pocket square, leaning on an old rabbit-ear TV set. Comic villain—funny rather than scary.
- **Owns:** Pricing rival card (`pricingPanel.ts`), Competition panel (`competition.ts`, `competitionPanel.ts`), cable promos, speed upgrades, 2-year bundles, cable outage excuses (`suggestions.ts`, `events.ts`, `briefing.ts`), "Win customers" guide quote (`guide.ts`).
- **Voice & cadence:** Theatrical, boastful, fast-talking cable monopolist. Smug and gloating when ahead (`friendly`/`delighted`), hilariously indignant and excuse-ridden when losing (`worried`/`alarmed`). Calls the player `"kid"`.
- **Pun & dad-joke lane:**
  - *Coax & copper:* `copper is king`, `coax them away`, `hands off my coax`, `crossed wires`, `glass wire`
  - *Classic cable stereotypes:* `glorious fine print`, `plus fees`, `upload speed? Nobody uses that anyway`, `9-to-5 service window`, `just minor static`, `temporary blip`, `don't touch that dial`, `stay tuned`
- **Do:** `"Copper just got faster!"` / `"Upload speed? Nobody uses that anyway."` / `"Cable down! Just minor static!"` / `"Outage? Please, just a routine 9-to-5 service window!"`
- **Don't:** Sound genuinely cruel, drop contractions into robotic prose (`"I am faster now"` / `"Let us see"`), or reuse the same boast when losing vs. winning.

---

## Enforced Test Guardrails (Read Before Editing Copy)

Automated unit and Playwright tests enforce strict word, character, and jargon limits across the UI. Check these before modifying any spoken string:

| Surface | Hard Limit / Rule | Watch Out For |
| --- | --- | --- |
| `src/ui/events.ts` (`newsOf`, `alertsOf`) | **`≤ 5` words** (`NEWS_WORDS = 5`, split on `/\s+/`) | No em-dashes: split with a period, comma, or colon. Also, non-rival `err` notices require `worried`/`alarmed`/`thinking`, and `ok` notices require `delighted`. |
| `src/ui/suggestions.ts` (`Suggestion`, `statusOf`) | **`text ≤ 30` chars**, **`detail ≤ 230` chars**, `detail` must not start with `text` | Must not match `CUSTOMERS_JARGON` (bans `leverage`, `covenant`, `DSCR`, `ARR`, `OCF`, `bps`, `×`, `churn`, `take rate`, `MRR`, `ARPU`, `CPGA`, `awareness`, `passings`, `cohort`, `conversion`, `funnel`). Phone `SayCard` ≤ 60 visible words. |
| `src/ui/bankPanel.ts` (`healthSay`) | **`≤ 5` words**, all 9 states unique; `penalty` must include the `%` step-up; Bank first view `≤ 45` visible words | `bank.test.ts` checks `/ARR/i` **without `\b`**—avoid words containing `arr` (e.g., `carry`, `narrow`, `warrant`, `arrange`) on Bank first view! |
| `src/ui/belleWords.ts` | `marketerSays ≤ 9` words (`/[a-z]{2,}/i`); `belleSays` & `spendingWords ≤ 18` words; `deedLine ≤ 16` words | Must pass `CUSTOMERS_JARGON` and contain no emoji. |
| `src/ui/briefing.ts` | `StepCard.say` / `emptySays ≤ 8` words (`SAY_WORDS`); first view `≤ 60` visible words and **zero vertical scroll** on 390×844 phone | No finance jargon on first view. |
| `src/ui/guide.ts` | **`≤ 95` total words per page** | Desktop copy must never say `tap`; phone copy must never say `click`. |
| `src/ui/glossary.ts` | `plain.length > 20` and **must end with `.`** | Do not end glossary `plain` entries with `!`. |
| `src/ui/investorSheet.ts` | `owners` block **`≤ 20` visible words** on day 0 (`e2e/bank.spec.ts`) | Leaves at most 12 words for `ownersView(state).words`. |
| `src/ui/customersPanel.ts` / `pricingPanel.ts` | Customers collapsed **`≤ 110`** visible words; Pricing **`≤ 100`** visible words | Keep panel headers tight and verify via Playwright specs. |
