/**
 * Browser entry point: the only file that touches the DOM.
 *
 * It reads `data-event` attributes, hands the event to the pure reducer,
 * repaints the regions that changed and puts focus somewhere sensible.
 * It makes no network request and stores nothing.
 */

import { CASES } from './cases.js';
import { initialState, reduce } from './state.js';
import { renderAll } from './view.js';

const regions = {
  status: document.getElementById('region-status'),
  case: document.getElementById('region-case'),
  review: document.getElementById('region-review'),
  checklist: document.getElementById('region-checklist'),
  approval: document.getElementById('region-approval'),
};
const announcer = document.getElementById('announcer');
const caseSelect = document.getElementById('case-select');
const caseSummary = document.getElementById('case-summary');

let state = initialState();
const painted = {};

function paint(focusId) {
  const previousFocus = document.activeElement?.id;
  const rendered = renderAll(state);
  for (const [name, element] of Object.entries(regions)) {
    if (painted[name] === rendered[name]) continue;
    element.innerHTML = rendered[name];
    painted[name] = rendered[name];
  }
  if (state.notice) announcer.textContent = state.notice;

  // Repainting replaces the focused element, so put focus back by id.
  const target = document.getElementById(focusId ?? previousFocus ?? '');
  if (target && target !== document.activeElement) target.focus({ preventScroll: !focusId });
}

/** Where focus should land after an event, when staying put would be wrong. */
function focusAfter(event, before, after) {
  switch (event.type) {
    case 'load':
    case 'clear':
      return 'status-heading';
    case 'approve':
      return after.approval ? 'preview-status' : 'approval-blockers';
    case 'simulate':
      return after.handoff ? 'preview-status' : undefined;
    case 'withdraw':
      return before.approval ? 'approve-btn' : undefined;
    default:
      return undefined;
  }
}

function dispatch(event) {
  const before = state;
  state = reduce(state, event);
  paint(focusAfter(event, before, state));
}

function eventFrom(element) {
  const { event: type, ...detail } = element.dataset;
  if (type === 'load') detail.caseId = caseSelect.value;
  return { type, ...detail };
}

function showCaseSummary() {
  caseSummary.textContent = CASES.find((candidate) => candidate.id === caseSelect.value)?.summary ?? '';
}

for (const candidate of CASES) {
  const option = document.createElement('option');
  option.value = candidate.id;
  option.textContent = candidate.label;
  caseSelect.append(option);
}
showCaseSummary();
caseSelect.addEventListener('change', showCaseSummary);

document.addEventListener('click', (domEvent) => {
  const button = domEvent.target.closest('button[data-event]');
  if (button) dispatch(eventFrom(button));
});

document.addEventListener('change', (domEvent) => {
  const input = domEvent.target.closest('input[data-event]');
  if (input?.checked) dispatch(eventFrom(input));
});

paint();
