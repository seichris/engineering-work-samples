/**
 * Screen state as a pure reducer.
 *
 * `reduce(state, event)` returns a new state and never touches the DOM, the
 * network or storage, so the approval rules can be tested without a browser.
 *
 * The rules that matter:
 *   - nothing is approved by default: every action needs an explicit Include
 *     or Leave out, and every review item needs an explicit decision;
 *   - `approve` is refused while anything is undecided;
 *   - approval only stamps the in-memory preview; `simulate` only builds a
 *     log of what each owner would receive, marked `sent: false`;
 *   - any change to the draft after approval withdraws the approval.
 */

import { CASES } from './cases.js';
import { buildPlan } from './plan.js';
import { PROPOSERS } from './proposer.js';

export const PERSONA = 'Operations manager (mock persona, no account)';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function initialState() {
  return {
    caseFile: null,
    plan: null,
    loadError: null,
    decisions: {},
    resolutions: {},
    openEvidence: [],
    approval: null,
    handoff: null,
    notice: '',
  };
}

const resolvable = (item) => item.options.length > 0;

export function progress(state) {
  const actions = state.plan?.actions ?? [];
  const items = state.plan?.reviewItems ?? [];
  const decidable = items.filter(resolvable);
  return {
    actionTotal: actions.length,
    actionDecided: actions.filter((action) => state.decisions[action.id]).length,
    included: actions.filter((action) => state.decisions[action.id] === 'include').length,
    reviewTotal: decidable.length,
    reviewResolved: decidable.filter((item) => state.resolutions[item.id]).length,
    reviewUnresolvable: items.length - decidable.length,
  };
}

/** Everything standing between the draft and an approval. Empty means ready. */
export function approvalBlockers(state) {
  if (!state.plan) return [{ code: 'no-case', message: 'Load a case first.', href: '#case-select' }];
  const { actions, reviewItems } = state.plan;
  const blockers = [];

  if (actions.length === 0) {
    blockers.push({
      code: 'no-actions',
      message: 'No supported action was proposed, so there is nothing to approve.',
      href: '#review-heading',
    });
  }

  const open = reviewItems.filter((item) => resolvable(item) && !state.resolutions[item.id]);
  if (open.length > 0) {
    blockers.push({
      code: 'open-review',
      message: `${plural(open.length, 'review item')} still ${open.length === 1 ? 'needs' : 'need'} your decision: ${open.map((item) => item.id).join(', ')}.`,
      href: `#review-${open[0].id}`,
    });
  }

  const undecided = actions.filter((action) => !state.decisions[action.id]);
  if (undecided.length > 0) {
    blockers.push({
      code: 'undecided',
      message: `${plural(undecided.length, 'action')} still ${undecided.length === 1 ? 'needs' : 'need'} Include or Leave out: ${undecided.map((action) => action.id).join(', ')}.`,
      href: `#action-${undecided[0].id}`,
    });
  } else if (actions.length > 0 && !actions.some((action) => state.decisions[action.id] === 'include')) {
    blockers.push({
      code: 'none-included',
      message: 'Every action is left out. Include at least one to approve a handoff.',
      href: `#action-${actions[0].id}`,
    });
  }

  return blockers;
}

export function phase(state) {
  if (state.loadError) return 'error';
  if (!state.plan) return 'empty';
  if (state.handoff) return 'simulated';
  if (state.approval) return 'approved';
  if (state.plan.actions.length === 0) return 'nothing';
  return approvalBlockers(state).length > 0 ? 'draft' : 'ready';
}

/** What the handoff would contain right now, approved or not. */
export function previewModel(state) {
  if (!state.plan) {
    return { groups: [], undecided: [], leftOut: [], reviewDecisions: [], reviewOpen: [] };
  }
  const { actions, reviewItems } = state.plan;
  const included = actions.filter((action) => state.decisions[action.id] === 'include');

  const groups = state.caseFile.owners
    .map((owner) => ({
      owner,
      actions: included
        .filter((action) => action.owner === owner)
        .map((action) => ({
          id: action.id,
          title: action.title,
          evidenceIds: [...new Set(action.citations.map((citation) => citation.excerptId))],
        })),
    }))
    .filter((group) => group.actions.length > 0);

  const reviewDecisions = [];
  const reviewOpen = [];
  for (const item of reviewItems) {
    const option = item.options.find((candidate) => candidate.id === state.resolutions[item.id]);
    if (option) {
      reviewDecisions.push({ itemId: item.id, outcome: option.outcome, summary: option.summary, owner: item.owner });
    } else {
      reviewOpen.push({ itemId: item.id, title: item.title });
    }
  }

  return {
    groups,
    undecided: actions.filter((action) => !state.decisions[action.id]),
    leftOut: actions.filter((action) => state.decisions[action.id] === 'exclude'),
    reviewDecisions,
    reviewOpen,
  };
}

function simulatedDeliveries(state) {
  const model = previewModel(state);
  const byOwner = new Map(
    state.caseFile.owners.map((owner) => [owner, { owner, actionIds: [], openItemIds: [] }]),
  );
  for (const group of model.groups) {
    byOwner.get(group.owner).actionIds = group.actions.map((action) => action.id);
  }
  const unrouted = [];
  for (const decision of model.reviewDecisions) {
    if (decision.outcome !== 'open') continue;
    if (byOwner.has(decision.owner)) byOwner.get(decision.owner).openItemIds.push(decision.itemId);
    else unrouted.push(decision.itemId);
  }
  return {
    deliveries: [...byOwner.values()].filter(
      (delivery) => delivery.actionIds.length > 0 || delivery.openItemIds.length > 0,
    ),
    unrouted,
  };
}

function load(caseId, cases) {
  const caseFile = cases.find((candidate) => candidate.id === caseId);
  if (!caseFile) {
    return {
      ...initialState(),
      loadError: `There is no case with the id “${String(caseId)}”.`,
      notice: 'The case could not be loaded. Nothing was proposed.',
    };
  }
  try {
    const proposer = PROPOSERS[caseFile.proposer ?? 'rules'];
    if (!proposer) throw new Error(`The case asks for an unknown proposer (“${caseFile.proposer}”).`);
    const plan = buildPlan(caseFile, proposer);
    const { reviewItems, actions } = plan;
    return {
      ...initialState(),
      caseFile,
      plan,
      notice: `Loaded ${caseFile.caseRef}: ${plural(caseFile.excerpts.length, 'excerpt')}, ${plural(actions.length, 'proposed action')}, ${plural(reviewItems.length, 'review item')}. Nothing is approved yet.`,
    };
  } catch (error) {
    // A bad case file or a failing proposer must leave the screen empty, not half-filled.
    return {
      ...initialState(),
      loadError: error instanceof Error ? error.message : 'The proposal could not be generated.',
      notice: 'The case could not be loaded. Nothing was proposed.',
    };
  }
}

/** Applies a change to the draft. An existing approval does not survive it. */
function changeDraft(state, patch, message) {
  const withdrawn = state.approval
    ? ` Approval withdrawn because the draft changed${state.handoff ? '; the earlier simulation was discarded' : ''}.`
    : '';
  return { ...state, ...patch, approval: null, handoff: null, notice: message + withdrawn };
}

/**
 * @param state from `initialState()` or a previous `reduce`
 * @param event `{ type, ... }`: load, clear, toggle-evidence, decide, resolve,
 *   approve, withdraw, simulate
 * @param options `now` is an ISO timestamp (injected so tests are deterministic)
 */
export function reduce(state, event, { now = new Date().toISOString(), cases = CASES } = {}) {
  switch (event.type) {
    case 'load':
      return load(event.caseId, cases);

    case 'clear':
      return { ...initialState(), notice: 'Cleared. No case is loaded.' };

    case 'toggle-evidence': {
      if (!state.plan) return state;
      const open = state.openEvidence.includes(event.key);
      return {
        ...state,
        openEvidence: open
          ? state.openEvidence.filter((key) => key !== event.key)
          : [...state.openEvidence, event.key],
        notice: '',
      };
    }

    case 'decide': {
      const action = state.plan?.actions.find((candidate) => candidate.id === event.actionId);
      if (!action || !['include', 'exclude'].includes(event.decision)) return state;
      if (state.decisions[action.id] === event.decision) return state;
      const decisions = { ...state.decisions, [action.id]: event.decision };
      const done = state.plan.actions.filter((candidate) => decisions[candidate.id]).length;
      const verb = event.decision === 'include' ? 'will be included in the handoff' : 'is left out of the handoff';
      return changeDraft(
        state,
        { decisions },
        `${action.id} ${verb}. ${done} of ${plural(state.plan.actions.length, 'action')} decided.`,
      );
    }

    case 'resolve': {
      const item = state.plan?.reviewItems.find((candidate) => candidate.id === event.itemId);
      const option = item?.options.find((candidate) => candidate.id === event.optionId);
      if (!option) return state;
      if (state.resolutions[item.id] === option.id) return state;
      const resolutions = { ...state.resolutions, [item.id]: option.id };
      const left = state.plan.reviewItems.filter(
        (candidate) => resolvable(candidate) && !resolutions[candidate.id],
      ).length;
      return changeDraft(
        state,
        { resolutions },
        `${item.id} decided: ${option.label}. ${left === 0 ? 'No review items left open.' : `${plural(left, 'review item')} still open.`}`,
      );
    }

    case 'approve': {
      if (state.approval) return state;
      const blockers = approvalBlockers(state);
      if (blockers.length > 0) {
        return {
          ...state,
          notice: `Not approved. ${blockers.map((blocker) => blocker.message).join(' ')}`,
        };
      }
      const model = previewModel(state);
      return {
        ...state,
        approval: {
          at: now,
          by: PERSONA,
          scope: 'local-preview',
          actionIds: model.groups.flatMap((group) => group.actions.map((action) => action.id)),
        },
        notice: 'Approved. Only the preview on this page changed. Nothing was sent or saved.',
      };
    }

    case 'withdraw': {
      if (!state.approval) return state;
      return {
        ...state,
        approval: null,
        handoff: null,
        notice: `Approval withdrawn. The handoff is a draft again${state.handoff ? ' and the simulation was discarded' : ''}.`,
      };
    }

    case 'simulate': {
      if (!state.approval) {
        return { ...state, notice: 'Not simulated. Approve the handoff first.' };
      }
      if (state.handoff) return state;
      const { deliveries, unrouted } = simulatedDeliveries(state);
      return {
        ...state,
        handoff: { simulated: true, sent: false, at: now, deliveries, unrouted },
        notice: `Handoff simulated for ${plural(deliveries.length, 'owner')}. No message was sent and no record was changed.`,
      };
    }

    default:
      return state;
  }
}
