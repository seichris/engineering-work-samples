import assert from 'node:assert/strict';

import { CASES } from '../src/cases.js';
import { initialState, reduce } from '../src/state.js';

export const NOW = '2026-12-07T09:00:00.000Z';

export const caseById = (id) => structuredClone(CASES.find((candidate) => candidate.id === id));

/** A proposer that returns exactly the actions it is given, like a model might. */
export const stubProposer = (actions) => ({
  info: { id: 'stub', label: 'Stub proposer', isModel: false, note: 'Test double.' },
  propose: () => ({ actions }),
});

export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** Applies events in order. Every intermediate state is frozen, so a mutating reducer throws. */
export function run(state, ...events) {
  return events.reduce(
    (current, event) => deepFreeze(reduce(current, event, { now: NOW })),
    deepFreeze(state),
  );
}

export const loadCase = (caseId) => run(initialState(), { type: 'load', caseId });

/** Loads a one-off case file that is not in the demo list. */
export const loadCustom = (caseFile) =>
  deepFreeze(reduce(initialState(), { type: 'load', caseId: caseFile.id }, { now: NOW, cases: [caseFile] }));

export const decideAll = (state, decision = 'include') =>
  run(state, ...state.plan.actions.map((action) => ({ type: 'decide', actionId: action.id, decision })));

/** Picks the first option of every open review item. */
export const resolveAll = (state) =>
  run(
    state,
    ...state.plan.reviewItems
      .filter((item) => item.options.length > 0)
      .map((item) => ({ type: 'resolve', itemId: item.id, optionId: item.options[0].id })),
  );

/** The opening tag of the element with this id, for asserting on its attributes. */
export function openingTag(markup, id) {
  const match = markup.match(new RegExp(`<[a-z0-9]+\\b[^>]*\\bid="${id}"[^>]*>`, 'i'));
  assert.ok(match, `expected an element with id="${id}"`);
  return match[0];
}

/** Everything between the opening tag with this id and the next closing tag of that kind. */
export function contentOf(markup, id, tagName) {
  const match = markup.match(new RegExp(`\\bid="${id}"[^>]*>([\\s\\S]*?)</${tagName}>`, 'i'));
  assert.ok(match, `expected a <${tagName}> with id="${id}"`);
  return match[1];
}
