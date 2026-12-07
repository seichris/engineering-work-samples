# Collections event review

A small TypeScript prototype of a review screen for account updates that arrive
from a CRM and a bank feed. It shows, for every delivery, whether the update was
accepted, ignored or quarantined and why, and gives an operator a queue where
they can inspect the source event and approve or dismiss a proposed change to
the internal case.

**Synthetic data, independent work.** Every account, case, name, ID and amount
is invented. This is an independent work sample. It is not affiliated with,
endorsed by, or built from the data or systems of any company.

It deliberately does not send messages, contact anyone, score or target people,
or make financial decisions. Nothing leaves the browser tab: there is no network
call, no storage, and an approval only changes the in-memory case preview.

## Run it

Requires Node.js 22.12+, 24 or 26 (the range the test runner supports). Checked
on Node 26.12 with npm 11.

```bash
npm install
npm run dev        # then open http://localhost:5173
```

```bash
npm test           # 85 unit and DOM tests (Vitest)
npm run typecheck  # tsc --noEmit, strict
npm run build      # typecheck, then a static build in dist/
npm run preview    # serve the built dist/ locally
```

Dev dependencies only: Vite, Vitest, TypeScript and happy-dom (for the DOM
tests). There are no runtime dependencies and no UI framework.

## Two-minute walkthrough

The page opens on the "Mixed morning feed": 12 deliveries across four accounts.

1. **Event log** lists every delivery in arrival order with its decision.
   Open #3 (duplicate) and #4 (stale) to read why each was ignored.
2. **Human review queue** lists what needs a person. Open `Q-010`: the
   inspector shows the source event as received and the proposed case change
   (balance $1,845.00 to $1,200.00). Approve it and watch the case table, the
   queue chip and the audit trail update.
3. Open `Q-005`. Its event ID was reused by delivery 7 with a different amount,
   so approval is on hold. Use "Open delivery 7", mark it as reviewed, then
   return to `Q-005`: it can now be approved or dismissed.
4. Open `Q-011` to see a proposal that carries a caution, and dismiss it. A
   reason is required.
5. Use "Restart and step through" and "Receive next event" to watch decisions
   being made one delivery at a time. `Q-001` is superseded when delivery 10
   arrives, unless you approve it first.
6. Switch the feed to "Replay after reconnect" (everything redelivered) or
   "Quiet feed" (empty states).

## How a delivery is handled

`ingest(state, delivery)` in [src/domain/ingest.ts](src/domain/ingest.ts) is a
pure function. Checks run in this order, and the first one that applies wins:

| Check | Outcome | Why |
| --- | --- | --- |
| Shape is wrong, or the type is not supported | Quarantined | Nothing is coerced or guessed. `"5"` is not a version and `2875.5` is not an amount in cents. |
| Event ID seen before, identical content | Ignored: duplicate | Feeds deliver at least once. Processing a redelivery again must change nothing. |
| Event ID seen before, different content | Quarantined: event ID conflict | Neither version is trusted automatically. The original's pending approval goes on hold until the conflict is reviewed. An approval already made is kept as recorded. |
| No internal case for the account | Quarantined: unknown account | There is nothing to propose a change to. |
| Version is not newer than the accepted one | Ignored: stale | Late, out-of-order snapshots must not roll a case back. |
| Otherwise | Accepted | Queued as a proposal. The case itself is not changed. |

An accepted event replaces any older proposal for the same account and aspect
that is still pending, which is then marked superseded.

## Why the safeguards exist

- **Idempotency by event ID.** At-least-once delivery means duplicates are
  normal. The same batch can be replayed any number of times and only the log
  grows.
- **Newest version wins, per account and event type.** Updates here are
  snapshots ("the balance is now X"), so an older snapshot is safe to drop.
- **Conflicts are held, not resolved.** A reused event ID with different
  content means one of the two is wrong. The tool refuses to pick, and blocks
  approval of the original until someone has looked.
- **Proposals, not writes.** The pipeline never changes a case. Only an
  explicit operator approval does, and the change is recomputed from the case
  as it is at that moment, so the operator approves exactly what is applied.
- **A person closes cases.** A zero balance only proposes "pending closure
  review".
- **Integer cents.** Amounts are whole minor units end to end; fractional or
  text amounts are rejected, and formatting uses integer arithmetic.
- **Feed content is untrusted.** Input is validated before use, IDs are kept in
  `Map`s so values like `constructor` cannot collide with object internals, and
  everything rendered is HTML-escaped.

## Code map

```
src/domain/     event handling, no DOM
  validate.ts   untrusted input to a typed event, or a list of problems
  ingest.ts     the decision pipeline (fresh, duplicate, stale, quarantine)
  proposals.ts  what an accepted event would change on a case
  review.ts     approve, dismiss, mark as reviewed, ID-conflict holds
src/fixtures/   synthetic cases and feed scenarios
src/ui/         one dashboard, rendered with escaped template strings
tests/          table-driven domain tests and happy-dom dashboard tests
```

## Assumptions and limits

- Events are versioned snapshots of one aspect of an account. A delta-style
  feed (individual payments, for example) would need gap detection instead of
  newest-wins, which is out of scope here.
- Each event type is trusted from one source only: balances from the bank
  feed, dispute status from the CRM.
- One dispute per case, one currency (USD), one operator, no persistence.
  Reloading the page resets everything.
- Marking an ID conflict as reviewed releases the hold on the original
  proposal. It never approves it; the operator still decides that separately.
- This is a prototype for discussion, not production software.
