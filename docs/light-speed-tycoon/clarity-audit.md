# Light Speed Tycoon — Game-Wide Clarity & Confusion Audit

Five parallel audits reviewed every non-character instruction, button label, tooltip, modal, legend, financial disclosure, and error/refusal message across the entire game (branch `character-voices`). Below are the highest-leverage confusion points ranked by player impact, with concrete plain-US-English fixes.

> **Already fixed on `character-voices`:**
> - Backwards `"Support costs too much"` headline when recommending a Good-support upgrade ([`suggestions.ts`](../../light-speed-tycoon/src/ui/suggestions.ts#L156))
> - Hardcoded `"second town"` advice on 3rd/4th towns ([`suggestions.ts`](../../light-speed-tycoon/src/ui/suggestions.ts#L135), [`growSheet.ts`](../../light-speed-tycoon/src/ui/growSheet.ts#L224))
> - Stray UK `"dearer"` in save migration notice ([`save.ts`](../../light-speed-tycoon/src/sim/save.ts#L666))
> - Pronoun/perspective slips in [`nextStep.ts`](../../light-speed-tycoon/src/ui/nextStep.ts#L48), [`raising.ts`](../../light-speed-tycoon/src/sim/raising.ts#L79), and [`suggestions.ts`](../../light-speed-tycoon/src/ui/suggestions.ts#L145)

>
> **Fixed in the first Tier 1 batch:** all of section 1; `Hide steps` in section 2; the cable prompt, cost legend, new-homes count and `coFull` alert in section 3. `raising.ts` and `suggestions.ts` no longer have Preston promise a town that can't come.
>
> **Fixed in the wording round:** everything else in Tiers 1, 2 and 3, except the two below. Some wording differs from what is suggested here, mostly to fit the word limits in the browser tests; the screens are the reference.
>
> **Left as is:** characters' spoken lines (their new wording is being decided separately), and the developer-syntax refusals (`setPricing needs...`), which no button in the game can trigger.
>
> **Correction:** the bank's penalty is +3% a year (`PENALTY_STEP_UP_BPS`), not the 2% quoted in section 4.

---

## Tier 1 — High-Impact Confusion & Misleading UI

### 1. Critical warnings hidden behind tiny `?` icons
- **Confirm dialogs** ([`confirm.ts`](../../light-speed-tycoon/src/ui/confirm.ts#L62-L73)): Every destructive confirmation hides `opts.detail` (non-refundable setup fees, `"Save or export first"`, `"your game ends here as a win"`) inside an unlabeled `?` (`"About this"`).
  - **Fix:** Render `opts.detail` visibly below `title`.
- **Game Over dialog** ([`gameOverDialog.ts`](../../light-speed-tycoon/src/ui/gameOverDialog.ts#L128-L141)): Hides both the exact reason you lost (`over.message`) and `"the clock has stopped and nothing more can be built"` behind `?`.
  - **Fix:** Show `over.message` and the frozen-town notice visibly.

### 2. Onboarding & Menu Traps
- **`"Got it"` permanently deletes all 5 steps** ([`nextStep.ts`](../../light-speed-tycoon/src/ui/nextStep.ts#L114)): New players click `"Got it"` to dismiss Step 1 and lose the entire checklist forever.
  - **Fix:** Rename to **`Hide steps`**.
- **Ambiguous Game Menu** ([`menu.ts`](../../light-speed-tycoon/src/ui/menu.ts#L93-L116)): `Save`/`Load`/`Export`/`Import` hide all explanations on touch/without hover; **`Rate card`** sounds like customer pricing instead of build costs & glossary; **`Update`** doesn't reassure players their town is kept.
  - **Fix:** Self-explanatory labels or visible muted sublabels (`Save checkpoint`, `Load checkpoint`, `Export save file`, `Import save file`, `Build costs & glossary`, `Update (keeps town)`).
- **Wrong toolbar-edge instructions on sideways folding screens** ([`guide.ts`](../../light-speed-tycoon/src/ui/guide.ts#L96), [`nextStep.ts`](../../light-speed-tycoon/src/ui/nextStep.ts#L44)): Devices ≤ 880px wide in `hold === 'side'` place the toolbar on the **left**, yet onboarding says `"at the bottom"`.
- **Mac Safari Install sheet says `"tap"`** ([`install.ts`](../../light-speed-tycoon/src/ui/install.ts#L107)): Branch `click` vs. `tap` on `way === 'dock'` and clarify why the installed app starts with separate storage.

### 3. Build Tools, Map Legends & Cabinet Cards
- **Cable tools show zero instructions in default glance mode** ([`tools.ts`](../../light-speed-tycoon/src/ui/tools.ts#L481-L506), [`floatingCard.ts`](../../light-speed-tycoon/src/ui/floatingCard.ts#L115)): Pre-quote cards set `quiet: true`, hiding `"Click or drag from a corner"` and `"must reach back to the CO"` until a run is already drawn.
  - **Fix:** Show a 1-line glance prompt (`Click or drag from corner` → `Pick another corner`).
- **Cost overlay legend hardcodes `"aerial / bore / rock"` even for a single method** ([`mapControls.ts`](../../light-speed-tycoon/src/ui/mapControls.ts#L435-L441)): Selecting Underground still shows `≤ $X/ft · aerial`; selecting Aerial still shows `bore` and `rock`.
  - **Fix:** Match legend rows to the active `mode`.
- **Cabinet hover glance card overcounts new passings** ([`tools.ts`](../../light-speed-tycoon/src/ui/tools.ts#L768-L774), [`cardGlance.ts`](../../light-speed-tycoon/src/ui/cardGlance.ts#L86)): Displays total `passingsNow` (including homes already covered by another cabinet) as `+120 homes passed`.
  - **Fix:** Show net new passings (`passingsNow - passingsServedElsewhere`, `new homes`) on the glance card and rename detail rows to `New passings`, `Already covered`, and `Lit right away`.
- **Map cabinet card says bare `"Upgrade"`** ([`locatedCard.ts`](../../light-speed-tycoon/src/ui/locatedCard.ts#L42)): Never says it adds a **1:32 splitter (+32 customer ports, uses 1 CO PON port)**.
  - **Fix:** Label **`Add splitter`** with **`+32 ports`** and a clear tooltip.
- **`coFull` alert tells players to add a line card even when all 8 slots are full** ([`events.ts`](../../light-speed-tycoon/src/ui/events.ts#L231-L233)): Check `olt.cards >= OLT_MAX_CARDS` and explain removing a cabinet frees a port (or suppress when maxed).

### 4. Financial, Bank, Investor & Buyout Clarity
- **Funding hints use banned Bank terms missing from the Bank UI** ([`funding.ts`](../../light-speed-tycoon/src/ui/funding.ts#L89-L127)): Says `"Draw $X from your credit line and take a term loan"`, whereas the Bank panel calls them **`Emergency cash`** (`Take`) and **`Loan`** (`Borrow`).
  - **Fix:** Match the Bank panel's exact tab and button names.
- **Two conflicting `"cash lasts"` numbers on Full Books** ([`briefing.ts`](../../light-speed-tycoon/src/ui/briefing.ts#L652-L658) vs. [`briefing.ts`](../../light-speed-tycoon/src/ui/briefing.ts#L1292-L1296)): `"At this pace your cash lasts about 3 months"` (includes building) sits inches above `"Cash lasts: Not burning cash"` (running costs only).
  - **Fix:** Explicitly tag them `"At this month’s spending (including building)"` vs. `"Cash lasts (running costs only)"` (`Covered by bills`).
- **Penalty rate `"Every loan now costs 2% more"`** ([`health.ts`](../../light-speed-tycoon/src/ui/health.ts#L90), [`bankPanel.ts`](../../light-speed-tycoon/src/ui/bankPanel.ts#L924)): Sounds like a tiny 2% fee instead of a **+2% annual interest rate hike**.
  - **Fix:** `"Yearly interest is 2% higher on every loan."`
- **Buyout checklist `"Be cash flow positive"` hides the 3-month average rule** ([`buyoutSheet.ts`](../../light-speed-tycoon/src/ui/buyoutSheet.ts#L57-L60)): Profitable players in months 1–2 see `+$4,200/mo` with an unchecked box and 0% bar.
  - **Fix:** Show `"Needs 3 closed months (1/3 so far)"` / `"3-month average after loan payments. Building doesn’t count."`
- **Investor ownership & top-up prose uses vague `"that part"` / `"plus that"` and hides the dollar floor** ([`investorSheet.ts`](../../light-speed-tycoon/src/ui/investorSheet.ts#L88-L109)): Name the `%` share and exact dollar minimum (`promisedMoney`), and fix `investorLine` when payout is capped below the promised floor.
- **Dense Wall Street jargon & raw enum leakage in bank notices** ([`debt.ts`](../../light-speed-tycoon/src/sim/debt.ts#L1483-L1555)): Uses `leverage`, `underwriting cash flow`, `debt-service coverage`, and raw `"back to penalty"` despite the UI deliberately using plain `"years of profit"` and `"earned per $1 of loan payments"`.

### 5. Pricing, Customers, Marketing & Competition Clarity
- **Pricing preview mixes *future* signups with *current-only* monthly income** ([`pricingPanel.ts`](../../light-speed-tycoon/src/ui/pricingPanel.ts#L563-L567)): `+48 new customers` sits right next to `-$600 income a month` (which excludes those 48 signups).
  - **Fix:** Clarify visible caps to **`future signups`**, **`current may leave`**, **`current bills/mo`**.
- **Pricing `"Who buys"` bars have icons only** ([`pricingPanel.ts`](../../light-speed-tycoon/src/ui/pricingPanel.ts#L1082-L1091)): Segment names (`Price-sensitive`, `Mainstream`, `Speed seekers`) and reservation-price warnings (`No plan ≤ $68`) are hidden in hover tooltips (unusable on touch).
- **Pricing `"Price lock"` clashes with `"Grandfathering"`** ([`pricingPanel.ts`](../../light-speed-tycoon/src/ui/pricingPanel.ts#L232-L304)): Reads like a new-customer contract, while errors call it `"Grandfathering"`.
- **Customers Support cards hide per-customer rates behind `?` and format `-0/mo cancel`** ([`customersPanel.ts`](../../light-speed-tycoon/src/ui/customersPanel.ts#L701-L711), [`customersPanel.ts`](../../light-speed-tycoon/src/ui/customersPanel.ts#L994-L998)): Show `$2 / $4 / $7 per customer` visibly, fix `-0/mo` → `0/mo`, and label 3-year value `'vs. now (3 yr)'`.
- **Competition `"You"` row pairs cheapest price (`$55 and up`) with fastest speed (`2 Gig`)** ([`competitionPanel.ts`](../../light-speed-tycoon/src/ui/competitionPanel.ts#L197-L199)): Looks like `$55` buys 2 Gig; label speeds `'up to download'` / `'up to upload'` when multiple tiers exist.
- **Referral credits buried inside `"The mix"` fold & look active when Off** ([`marketingPanel.ts`](../../light-speed-tycoon/src/ui/marketingPanel.ts#L238-L242), [`referralCredits.ts`](../../light-speed-tycoon/src/ui/referralCredits.ts#L80-L101)): Promote Referral credits or rename the fold to `Ad mix & referrals`, clarify `"$50 off for both neighbors"`, and mark preview figures as estimates when toggled Off.
- **Broken refusal matching on area-push cooldowns** ([`customers.ts`](../../light-speed-tycoon/src/sim/customers.ts#L2452), [`glance.ts`](../../light-speed-tycoon/src/ui/glance.ts#L102-L103)): `glance.ts` still regex-matches `"campaign"` after the sim renamed it to `"area push"`, causing cooldown refusals to fall back to cryptic `"Not possible now"` without showing `availableDay`.

---

## Tier 2 — Medium-Impact Polish & Consistency

1. **Bank edge-case bugs** ([`bankPanel.ts`](../../light-speed-tycoon/src/ui/bankPanel.ts#L659-L665), [`bankPanel.ts`](../../light-speed-tycoon/src/ui/bankPanel.ts#L1204), [`bankPanel.ts`](../../light-speed-tycoon/src/ui/bankPanel.ts#L1305), [`bankPanel.ts`](../../light-speed-tycoon/src/ui/bankPanel.ts#L1954)):
   - `"Half"` and `"All"` emergency-cash buttons can both show the exact same `$10,000` amount when cash is low.
   - `"short"` calculation uses `Math.max(0, cashAtClose)` so overdraft shortfalls under-report how much cash is needed.
   - Cure flag `"This fixes it"` implies immediate penalty removal (actually requires 2 good closes); `"Missed payment: late fee"` hides the immediate borrowing freeze.
   - Prepay form hides accrued interest until the confirm button (`Pay $10,040` for `$10,000` typed).
   - `"Cash at the close"` (Bank, pre-loan) vs. `"Cash expected at that close"` (Briefing, post-loan) measure different figures.
2. **Terminology & glossary cleanup**:
   - **Aerial make-ready vs. city permit**: Street inspect card ([`cardGlance.ts`](../../light-speed-tycoon/src/ui/cardGlance.ts#L195)) labels aerial make-ready `"Permit / waiting on city"`, and unlit fiber `"Spare"` (better: `"Make-ready / waiting on utility"` and `"Unlit"`).
   - **Segment naming**: `span` vs. `block` vs. `street` — especially Job Watch saying `"2 of 5 streets to go"` while building 5 spans on a single road ([`jobWatch.ts`](../../light-speed-tycoon/src/ui/jobWatch.ts#L260)).
   - **Unqualified `"ports"`**: Distinguish **`PON ports`** (CO) vs. **`customer ports`** (cabinet) in [`officePanel.ts`](../../light-speed-tycoon/src/ui/officePanel.ts#L161-L187) and [`tools.ts`](../../light-speed-tycoon/src/ui/tools.ts#L783-L815).
   - **Dead `annotateTerms` links**: [`constructionPanel.ts`](../../light-speed-tycoon/src/ui/constructionPanel.ts#L185) matches zero glossary patterns; add standalone `bore`, `drop line`, `central office`, and `span` to [`glossary.ts`](../../light-speed-tycoon/src/ui/glossary.ts#L142-L156).
   - **`"Rivals by home"` button vs. `"Who homes chose"` legend** ([`toolbar.ts`](../../light-speed-tycoon/src/ui/toolbar.ts#L117-L125)): Unify under **`Providers by home`**.
   - **Overloaded `"New town"` / `"Start a new town"`** ([`gameOverDialog.ts`](../../light-speed-tycoon/src/ui/gameOverDialog.ts#L120), [`startScreen.ts`](../../light-speed-tycoon/src/ui/startScreen.ts#L393)): Use **`Start a new game`** on Game Over and **`Different town`** on Start Screen.
   - **Ambiguous `(at least 500)`** on Take Rate milestone ([`milestonesPanel.ts`](../../light-speed-tycoon/src/ui/milestonesPanel.ts#L212)): Clarify **`(500+ passed)`**.
   - **Contract buyout wording** ([`competition.ts`](../../light-speed-tycoon/src/ui/competition.ts#L135), [`customersPanel.ts`](../../light-speed-tycoon/src/ui/customersPanel.ts#L391)): Clarify `"Pay a $300 contract buyout only when a bundled home switches to you"`.
   - **Customers empty state & two share percentages** ([`customersPanel.ts`](../../light-speed-tycoon/src/ui/customersPanel.ts#L683-L695)): Make empty-state text visible without `?`, label `Whole town` vs. `of lit homes`, and rename the overlay toggle from `Map` to `Color map`.
   - **Pricing local promos & Extras row** ([`pricingPanel.ts`](../../light-speed-tycoon/src/ui/pricingPanel.ts#L901-L1002)): Add `"Local cable promos"` heading, `"% off"` unit on promo input, `"Marketing"` label on Extras row, and warn or clarify when `"Change"` leaves unsaved edits.
   - **Onboarding clarifications** ([`guide.ts`](../../light-speed-tycoon/src/ui/guide.ts#L137-L158)): Tell players where `1x` is (`top left`), mention aerial make-ready takes longer than underground permits, and clarify Step 2 Cabinet placement.

---

## Tier 3 — Low-Impact Polish

- **Alert tray & SayCard micro-UX** ([`alertTray.ts`](../../light-speed-tycoon/src/ui/alertTray.ts#L152-L153), [`sayCard.ts`](../../light-speed-tycoon/src/ui/sayCard.ts#L63)): Hint `"Click again to see the next one"` on multi-count alerts, and tooltip `'Not now'` as `'Hide this reminder for a few months'`.
- **Start screen Import error overwrites the button label** ([`startScreen.ts`](../../light-speed-tycoon/src/ui/startScreen.ts#L408)): Keep button text `'Import a town'` and display errors in a separate status line.
- **Share Sale sheet** ([`shareSale.ts`](../../light-speed-tycoon/src/ui/shareSale.ts#L44-L141)): Punctuate `"Post on:"`, use `"homes passed"` / `"homes lit"` instead of `"homes on fiber"`, and `"Copy text"` instead of `"Copy words"`.
- **Remove-tool hint mentions `"make-ready"` on underground spans** ([`tools.ts`](../../light-speed-tycoon/src/ui/tools.ts#L877)): Branch on `span.method === 'aerial'`.
- **Multi-town HUD tooltip & Briefing kicker** ([`hud.ts`](../../light-speed-tycoon/src/ui/hud.ts#L55), [`briefing.ts`](../../light-speed-tycoon/src/ui/briefing.ts#L1714)): Clarify which HUD numbers are town-specific vs. company-wide, and append `· All towns` to multi-town Briefings.
- **Garden-path / developer-syntax refusals** ([`sales.ts`](../../light-speed-tycoon/src/sim/sales.ts#L1839-L2277), [`buyout.ts`](../../light-speed-tycoon/src/sim/buyout.ts#L306), [`save.ts`](../../light-speed-tycoon/src/sim/save.ts#L643)): Replace `"to keep it on it"` with `"to keep them on that plan"` and replace schema syntax (`setPricing needs...`) with plain text.
