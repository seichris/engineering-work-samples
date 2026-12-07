import assert from 'node:assert/strict';
import test from 'node:test';

import { approvalBlockers, PERSONA, phase, previewModel } from '../src/state.js';
import { renderApproval, renderChecklist, renderStatus } from '../src/view.js';
import { contentOf, decideAll, loadCase, NOW, openingTag, resolveAll, run } from './helpers.js';

const blockerCodes = (state) => approvalBlockers(state).map((blocker) => blocker.code);
const ready = (caseId = 'gaps') => decideAll(resolveAll(loadCase(caseId)));

test('loading a case decides nothing and approves nothing', () => {
  const state = loadCase('gaps');
  assert.deepEqual(state.decisions, {});
  assert.deepEqual(state.resolutions, {});
  assert.equal(state.approval, null);
  assert.equal(state.handoff, null);
  assert.equal(phase(state), 'draft');

  const checklist = renderChecklist(state);
  assert.doesNotMatch(checklist, /\schecked/);
  assert.equal((checklist.match(/Proposed, undecided/g) ?? []).length, 5);
});

test('approve is refused while a review item is open, and says which', () => {
  const state = decideAll(loadCase('gaps'));
  assert.deepEqual(blockerCodes(state), ['open-review']);

  const attempted = run(state, { type: 'approve' });
  assert.equal(attempted.approval, null);
  assert.match(attempted.notice, /^Not approved\. 2 review items still need your decision: R1, R2\./);

  const oneLeft = run(state, { type: 'resolve', itemId: 'R1', optionId: 'use-1' });
  assert.equal(run(oneLeft, { type: 'approve' }).approval, null);
  assert.match(approvalBlockers(oneLeft)[0].message, /1 review item still needs your decision: R2\./);
});

test('approve is refused while any action is undecided', () => {
  const state = run(resolveAll(loadCase('gaps')), { type: 'decide', actionId: 'A1', decision: 'include' });
  assert.deepEqual(blockerCodes(state), ['undecided']);
  assert.match(approvalBlockers(state)[0].message, /4 actions still need Include or Leave out: A2, A3, A4, A5\./);
  assert.equal(run(state, { type: 'approve' }).approval, null);
});

test('approve is refused when every action is left out', () => {
  const state = decideAll(resolveAll(loadCase('gaps')), 'exclude');
  assert.deepEqual(blockerCodes(state), ['none-included']);
  assert.equal(run(state, { type: 'approve' }).approval, null);
});

test('approve is refused when no case is loaded or nothing was proposed', () => {
  const empty = run({ ...loadCase('gaps'), plan: null, caseFile: null }, { type: 'approve' });
  assert.equal(empty.approval, null);
  assert.deepEqual(blockerCodes(empty), ['no-case']);

  const nothing = run(loadCase('no-evidence'), { type: 'approve' });
  assert.equal(nothing.approval, null);
  assert.deepEqual(blockerCodes(nothing), ['no-actions']);
});

test('unknown ids and unknown choices are ignored rather than recorded', () => {
  const state = loadCase('gaps');
  assert.equal(run(state, { type: 'decide', actionId: 'A99', decision: 'include' }), state);
  assert.equal(run(state, { type: 'decide', actionId: 'A1', decision: 'approve' }), state);
  assert.equal(run(state, { type: 'resolve', itemId: 'R1', optionId: 'whatever' }), state);
  assert.equal(run(state, { type: 'resolve', itemId: 'R99', optionId: 'use-1' }), state);
  assert.equal(run(state, { type: 'send-for-real' }), state);
});

test('approval needs every decision, then stamps only the local preview', () => {
  const state = run(
    loadCase('gaps'),
    { type: 'resolve', itemId: 'R1', optionId: 'use-1' },
    { type: 'resolve', itemId: 'R2', optionId: 'open-gap' },
    { type: 'decide', actionId: 'A1', decision: 'include' },
    { type: 'decide', actionId: 'A2', decision: 'include' },
    { type: 'decide', actionId: 'A3', decision: 'include' },
    { type: 'decide', actionId: 'A4', decision: 'include' },
    { type: 'decide', actionId: 'A5', decision: 'exclude' },
  );
  assert.deepEqual(blockerCodes(state), []);
  assert.equal(phase(state), 'ready');
  assert.equal(state.approval, null, 'being ready is not being approved');

  const approved = run(state, { type: 'approve' });
  assert.deepEqual(approved.approval, {
    at: NOW,
    by: PERSONA,
    scope: 'local-preview',
    actionIds: ['A1', 'A2', 'A3', 'A4'],
  });
  assert.equal(approved.handoff, null, 'approving does not hand anything off');
  assert.equal(phase(approved), 'approved');
  assert.match(approved.notice, /Only the preview on this page changed\. Nothing was sent or saved\./);

  // Approving changed nothing else.
  for (const key of ['caseFile', 'plan', 'decisions', 'resolutions', 'openEvidence', 'loadError']) {
    assert.deepEqual(approved[key], state[key], key);
  }
  // Approving twice is a no-op.
  assert.equal(run(approved, { type: 'approve' }), approved);
});

test('simulate is refused before approval', () => {
  const state = run(ready(), { type: 'simulate' });
  assert.equal(state.handoff, null);
  assert.match(state.notice, /Not simulated\. Approve the handoff first\./);
});

test('simulating builds a per-owner log that is marked simulated and not sent', () => {
  const approved = run(
    loadCase('gaps'),
    { type: 'resolve', itemId: 'R1', optionId: 'escalate' },
    { type: 'resolve', itemId: 'R2', optionId: 'prerequisite' },
    { type: 'decide', actionId: 'A1', decision: 'include' },
    { type: 'decide', actionId: 'A2', decision: 'exclude' },
    { type: 'decide', actionId: 'A3', decision: 'exclude' },
    { type: 'decide', actionId: 'A4', decision: 'include' },
    { type: 'decide', actionId: 'A5', decision: 'include' },
    { type: 'approve' },
  );
  const simulated = run(approved, { type: 'simulate' });

  assert.deepEqual(simulated.handoff, {
    simulated: true,
    sent: false,
    at: NOW,
    deliveries: [
      { owner: 'Procurement lead', actionIds: ['A1'], openItemIds: [] },
      // No action for the contracts manager, but the escalated conflict still reaches them.
      { owner: 'Contracts manager', actionIds: [], openItemIds: ['R1'] },
      { owner: 'Compliance officer', actionIds: ['A4', 'A5'], openItemIds: [] },
    ],
    unrouted: [],
  });
  assert.equal(phase(simulated), 'simulated');
  assert.match(simulated.notice, /No message was sent and no record was changed\./);

  const markup = renderApproval(simulated);
  assert.match(markup, /Simulated delivery log/);
  assert.equal((markup.match(/Not sent \(simulation\)/g) ?? []).length, 3);
  assert.match(markup, /Handoff simulated\./);
  // Simulating twice does not build a second log.
  assert.equal(run(simulated, { type: 'simulate' }), simulated);
});

test('changing the draft after approval withdraws the approval and discards the simulation', () => {
  const simulated = run(ready(), { type: 'approve' }, { type: 'simulate' });
  assert.ok(simulated.approval && simulated.handoff);

  const afterDecision = run(simulated, { type: 'decide', actionId: 'A2', decision: 'exclude' });
  assert.equal(afterDecision.approval, null);
  assert.equal(afterDecision.handoff, null);
  assert.match(afterDecision.notice, /Approval withdrawn because the draft changed; the earlier simulation was discarded\./);
  assert.equal(phase(afterDecision), 'ready');

  const approved = run(ready(), { type: 'approve' });
  const afterResolution = run(approved, { type: 'resolve', itemId: 'R1', optionId: 'escalate' });
  assert.equal(afterResolution.approval, null);
  assert.match(afterResolution.notice, /Approval withdrawn because the draft changed\./);

  // Re-selecting the choice already made is not a change.
  assert.equal(run(approved, { type: 'decide', actionId: 'A1', decision: 'include' }), approved);
  // Reading evidence is not a change either.
  assert.deepEqual(run(approved, { type: 'toggle-evidence', key: 'A1:0' }).approval, approved.approval);
});

test('withdraw returns the handoff to a draft without touching the decisions', () => {
  const simulated = run(ready(), { type: 'approve' }, { type: 'simulate' });
  const withdrawn = run(simulated, { type: 'withdraw' });
  assert.equal(withdrawn.approval, null);
  assert.equal(withdrawn.handoff, null);
  assert.deepEqual(withdrawn.decisions, simulated.decisions);
  assert.deepEqual(withdrawn.resolutions, simulated.resolutions);
  assert.equal(phase(withdrawn), 'ready');
});

test('loading another case or clearing starts from nothing approved', () => {
  const approved = run(ready(), { type: 'approve' });

  const reloaded = run(approved, { type: 'load', caseId: 'complete' });
  assert.equal(reloaded.approval, null);
  assert.deepEqual(reloaded.decisions, {});
  assert.equal(reloaded.caseFile.id, 'complete');

  const cleared = run(approved, { type: 'clear' });
  assert.equal(cleared.plan, null);
  assert.equal(cleared.approval, null);
  assert.equal(phase(cleared), 'empty');
});

test('the approve control lists what blocks it until the draft is ready, then offers approval', () => {
  const blocked = renderApproval(loadCase('gaps'));
  const blockedButton = openingTag(blocked, 'approve-btn');
  assert.match(blockedButton, /aria-disabled="true"/);
  assert.match(blockedButton, /aria-describedby="approval-blockers"/);
  const reasons = contentOf(blocked, 'approval-blockers', 'div');
  assert.match(reasons, /href="#review-R1">2 review items still need your decision: R1, R2\./);
  assert.match(reasons, /href="#action-A1">5 actions still need Include or Leave out: A1, A2, A3, A4, A5\./);
  assert.match(blocked, /Draft, not approved\./);
  assert.doesNotMatch(blocked, /id="simulate-btn"/);

  const readyMarkup = renderApproval(ready());
  const readyButton = openingTag(readyMarkup, 'approve-btn');
  assert.doesNotMatch(readyButton, /aria-disabled/);
  assert.match(readyMarkup, /Ready\. You would approve 5 actions for 4 owners\./);
  assert.match(readyMarkup, /Draft, not approved\./, 'ready is still a draft until Approve is selected');

  const approvedMarkup = renderApproval(run(ready(), { type: 'approve' }));
  assert.doesNotMatch(approvedMarkup, /id="approve-btn"/);
  assert.match(approvedMarkup, /id="simulate-btn"/);
  assert.match(approvedMarkup, /id="withdraw-btn"/);
  assert.match(approvedMarkup, /Approved, not sent\./);
  assert.match(approvedMarkup, new RegExp(`<time datetime="${NOW}">`));
});

test('the preview holds only included actions, grouped by owner, with every review decision', () => {
  const state = run(
    loadCase('gaps'),
    { type: 'resolve', itemId: 'R1', optionId: 'use-2' },
    { type: 'decide', actionId: 'A1', decision: 'include' },
    { type: 'decide', actionId: 'A3', decision: 'include' },
    { type: 'decide', actionId: 'A4', decision: 'include' },
    { type: 'decide', actionId: 'A5', decision: 'exclude' },
  );
  const model = previewModel(state);

  assert.deepEqual(
    model.groups.map((group) => [group.owner, group.actions.map((action) => [action.id, action.evidenceIds])]),
    [
      ['Procurement lead', [['A1', ['E1', 'E2']]]],
      ['Contracts manager', [['A3', ['E3', 'E4']]]],
      ['Compliance officer', [['A4', ['E5']]]],
    ],
  );
  assert.deepEqual(model.undecided.map((action) => action.id), ['A2']);
  assert.deepEqual(model.leftOut.map((action) => action.id), ['A5']);
  assert.deepEqual(model.reviewDecisions, [
    {
      itemId: 'R1',
      outcome: 'decided',
      owner: 'Contracts manager',
      summary: 'A3: use 45 days, per E4. E3 states otherwise and needs correcting.',
    },
  ]);
  assert.deepEqual(model.reviewOpen, [{ itemId: 'R2', title: 'Missing evidence: food-safety certificate' }]);

  const markup = renderApproval(state);
  assert.match(markup, /Evidence: E1, E2/);
  assert.match(markup, /A3: use 45 days, per E4\./);
  assert.match(markup, /Not yet decided/);
  assert.match(markup, /Left out by you/);
});

test('the status steps follow the work: to do, done, and waiting on what comes before', () => {
  const stepStates = (state) =>
    [...renderStatus(state).matchAll(/<span class="step__state">([^<]+)<\/span>/g)].map((match) => match[1]);
  const currentStep = (state) =>
    renderStatus(state).match(/aria-current="step">\s*<span class="step__name">([^<]+)</)?.[1];

  const loaded = loadCase('gaps');
  assert.deepEqual(stepStates(loaded), ['Done', 'To do', 'To do', 'Waiting', 'Waiting']);
  assert.equal(currentStep(loaded), 'Decide review items');

  const prepared = ready();
  assert.deepEqual(stepStates(prepared), ['Done', 'Done', 'Done', 'To do', 'Waiting']);
  assert.equal(currentStep(prepared), 'Approve');

  const allExcluded = decideAll(prepared, 'exclude');
  assert.deepEqual(stepStates(allExcluded), ['Done', 'Done', 'To do', 'Waiting', 'Waiting']);
  assert.equal(currentStep(allExcluded), 'Decide each action');

  const approved = run(prepared, { type: 'approve' });
  assert.deepEqual(stepStates(approved), ['Done', 'Done', 'Done', 'Done', 'To do']);
  assert.deepEqual(stepStates(run(approved, { type: 'simulate' })), ['Done', 'Done', 'Done', 'Done', 'Done']);

  assert.deepEqual(stepStates(loadCase('no-evidence')), ['Done', 'Blocked', 'Waiting', 'Waiting', 'Waiting']);
  assert.deepEqual(stepStates(loadCase('complete')), ['Done', 'Done', 'To do', 'Waiting', 'Waiting']);
});
