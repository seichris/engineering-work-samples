# Vendor onboarding handoff

A browser work sample for reviewing a vendor onboarding case. An operations manager loads a synthetic case, checks the evidence behind each proposed action, resolves review items, and approves a preview of the handoff by owner.

## Run locally

Use Node.js 22 or later. From this directory, run:

```sh
npm start
```

Open [the local demo](http://127.0.0.1:4173/). The browser loads the JavaScript modules directly, with zero package dependencies. Run `npm test` to check the proposal, review, approval, and HTTP entry point.

## One-minute walkthrough

1. Load **Vendor pack with a conflict and a missing certificate**. The draft shows five actions and two review items. Approval is disabled.
2. Open **Evidence E1** under the trade licence action. The cited passage is shown beside its source.
3. Escalate the conflict between the 30-day and 45-day terms. Keep the food-safety certificate as a go-live prerequisite.
4. Choose **Include in handoff** or **Leave out** for each action. Include at least one, then select **Approve handoff (preview only)**.
5. Select **Simulate handoff (nothing is sent)** to see the action IDs and open review items grouped by owner.

The **no evidence** scenario keeps approval disabled. The **proposer fault** scenario withholds a proposed action whose quote does not occur in its cited excerpt.

## Design

- `src/proposer.js` drafts actions using local keyword rules. A production model could implement the same proposer interface.
- `src/plan.js` validates cited passages and owners and makes conflicts and document gaps visible.
- `src/state.js` records explicit decisions and revokes approval when a decision changes. Approval and simulation update only the in-memory preview.

This independent sample uses fictional cases and a loopback-only server. Its scope is vendor onboarding review with curated English excerpts.
