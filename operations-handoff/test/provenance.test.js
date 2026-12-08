import assert from 'node:assert/strict';
import test from 'node:test';

import { CASES, OWNERS } from '../src/cases.js';
import { buildPlan } from '../src/plan.js';
import { PROPOSERS } from '../src/proposer.js';
import { renderCase, renderChecklist, renderReview } from '../src/view.js';
import { caseById, contentOf, loadCase, loadCustom, openingTag, run, stubProposer } from './helpers.js';

const validAction = (overrides = {}) => ({
  title: 'Check the trade licence copy and its expiry date',
  owner: 'Procurement lead',
  citations: [
    {
      excerptId: 'E1',
      quote: 'A valid trade licence copy must be on file before a purchase order is raised for a new vendor.',
    },
  ],
  ...overrides,
});

test('every proposed action in every demo case has a known owner and at least one citation', () => {
  for (const caseFile of CASES) {
    const plan = buildPlan(caseFile, PROPOSERS[caseFile.proposer]);
    for (const action of plan.actions) {
      assert.ok(OWNERS.includes(action.owner), `${caseFile.id} ${action.id} owner`);
      assert.ok(action.citations.length > 0, `${caseFile.id} ${action.id} has no citation`);
    }
  }
});

test('each citation points at the exact quoted text inside the excerpt it names', () => {
  for (const caseFile of CASES) {
    const plan = buildPlan(caseFile, PROPOSERS[caseFile.proposer]);
    for (const action of plan.actions) {
      for (const citation of action.citations) {
        const excerpt = caseFile.excerpts.find((candidate) => candidate.id === citation.excerptId);
        assert.ok(excerpt, `${action.id} cites ${citation.excerptId}, which is not in ${caseFile.id}`);
        assert.ok(citation.quote.trim().length > 0);
        assert.equal(excerpt.text.slice(citation.start, citation.end), citation.quote);
        assert.equal(citation.source, excerpt.source);
        assert.equal(citation.role, excerpt.role);
      }
    }
  }
});

test('the default case traces each action to the expected excerpts and owner', () => {
  const plan = buildPlan(caseById('gaps'), PROPOSERS.rules);
  assert.deepEqual(
    plan.actions.map((action) => [action.id, action.owner, action.citations.map((citation) => citation.excerptId)]),
    [
      ['A1', 'Procurement lead', ['E1', 'E2']],
      ['A2', 'Finance, accounts payable', ['E2', 'E3']],
      ['A3', 'Contracts manager', ['E3', 'E4']],
      ['A4', 'Compliance officer', ['E5']],
      ['A5', 'Compliance officer', ['E2', 'E6']],
    ],
  );
  assert.deepEqual(plan.usedBy, {
    E1: ['A1'],
    E2: ['A1', 'A2', 'A5'],
    E3: ['A2', 'A3'],
    E4: ['A3'],
    E5: ['A4'],
    E6: ['A5'],
  });
});

test('an action whose quote is not in the cited excerpt is withheld and raised for review', () => {
  const invented = validAction({
    title: 'Waive the licence check',
    citations: [{ excerptId: 'E1', quote: 'Licence checks are optional for returning vendors.' }],
  });
  const plan = buildPlan(caseById('gaps'), stubProposer([validAction(), invented]));

  assert.deepEqual(plan.actions.map((action) => action.title), [validAction().title]);
  assert.equal(plan.reviewItems.length, 1);
  const [item] = plan.reviewItems;
  assert.equal(item.kind, 'unverified-citation');
  assert.match(item.title, /Waive the licence check/);
  assert.match(item.detail, /does not appear in E1/);
  assert.deepEqual(item.claimed, [
    { excerptId: 'E1', quote: 'Licence checks are optional for returning vendors.' },
  ]);
  assert.deepEqual(item.options.map((option) => option.id), ['discard', 'manual-check']);
});

test('the shipped fault-injection case withholds the made-up action and keeps the five real ones', () => {
  const state = loadCase('proposer-fault');
  assert.equal(state.plan.actions.length, 5);
  assert.ok(state.plan.actions.every((action) => !/Waive/.test(action.title)));
  assert.deepEqual(state.plan.reviewItems.map((item) => item.kind), ['unverified-citation']);

  const review = renderReview(state);
  assert.match(review, /Unsupported proposal withheld: Waive the food-safety certificate for this vendor/);
  assert.match(review, /Claimed quote, attributed to E5, not verified/);
  assert.doesNotMatch(renderChecklist(state), /Waive the food-safety certificate/);
});

test('an action with no citation, an unknown excerpt, an unknown owner or no owner never reaches the checklist', () => {
  const cases = [
    [validAction({ citations: [] }), /cites no evidence/],
    [validAction({ citations: undefined }), /cites no evidence/],
    [validAction({ citations: [{ excerptId: 'E99', quote: 'Anything.' }] }), /E99, which is not in this case/],
    [validAction({ citations: [{ excerptId: 'E1', quote: '   ' }] }), /without quoting any text/],
    [validAction({ owner: 'Chief executive' }), /not in this customer's role list/],
    [validAction({ owner: '' }), /names no owner/],
    [validAction({ title: '' }), /has no title/],
    [null, /not a readable action/],
  ];
  for (const [candidate, reason] of cases) {
    const plan = buildPlan(caseById('gaps'), stubProposer([candidate]));
    assert.deepEqual(plan.actions, [], `should be withheld: ${reason}`);
    assert.equal(plan.reviewItems.length, 1);
    assert.equal(plan.reviewItems[0].kind, 'unverified-citation');
    assert.match(plan.reviewItems[0].detail, reason);
  }
});

test('a claimed value that is not in the quoted text is rejected, so a conflict cannot be invented or hidden', () => {
  const candidate = {
    title: 'Record the agreed payment terms',
    owner: 'Contracts manager',
    citations: [
      { excerptId: 'E3', quote: 'Payment terms for new vendors are 30 days net.', value: '60 days' },
    ],
  };
  const plan = buildPlan(caseById('gaps'), stubProposer([candidate]));
  assert.deepEqual(plan.actions, []);
  assert.match(plan.reviewItems[0].detail, /claims a value \(“60 days”\) that is not in the text it quotes from E3/);
});

test('a proposer that returns no usable shape proposes nothing rather than crashing', () => {
  for (const proposal of [undefined, null, {}, { actions: 'A1' }]) {
    const plan = buildPlan(caseById('gaps'), { info: stubProposer([]).info, propose: () => proposal });
    assert.deepEqual(plan.actions, []);
    assert.equal(plan.reviewItems[0].kind, 'no-evidence');
  }
});

test('each evidence control opens the excerpt its action relied on, with the relied-on sentence marked', () => {
  const closed = loadCase('gaps');
  const markup = renderChecklist(closed);

  for (const action of closed.plan.actions) {
    action.citations.forEach((citation, index) => {
      const button = openingTag(markup, `ev-btn-${action.id}-${index}`);
      assert.match(button, /aria-expanded="false"/);
      assert.match(button, new RegExp(`aria-controls="ev-panel-${action.id}-${index}"`));
      assert.match(button, new RegExp(`data-key="${action.id}:${index}"`));
      assert.match(openingTag(markup, `ev-panel-${action.id}-${index}`), /\shidden>/);
      assert.match(contentOf(markup, `ev-btn-${action.id}-${index}`, 'button'), new RegExp(`Evidence ${citation.excerptId}:`));
    });
  }

  // A3 relies on E3 for payment terms: opening it shows E3 with only that sentence marked.
  const open = run(closed, { type: 'toggle-evidence', key: 'A3:0' });
  const opened = renderChecklist(open);
  assert.match(openingTag(opened, 'ev-btn-A3-0'), /aria-expanded="true"/);
  assert.doesNotMatch(openingTag(opened, 'ev-panel-A3-0'), /hidden/);
  const panel = contentOf(opened, 'ev-panel-A3-0', 'div');
  assert.match(panel, /<mark>Payment terms for new vendors are 30 days net\.<\/mark>/);
  assert.match(panel, /Bank details for a new vendor must be verified by call-back/);
  assert.match(panel, /href="#excerpt-E3"/);
  // Other panels stay closed.
  assert.match(openingTag(opened, 'ev-panel-A3-1'), /\shidden>/);

  const reclosed = run(open, { type: 'toggle-evidence', key: 'A3:0' });
  assert.match(openingTag(renderChecklist(reclosed), 'ev-panel-A3-0'), /\shidden>/);
});

test('the case file links each excerpt to the actions that rely on it and the review items that flag it', () => {
  const markup = renderCase(loadCase('gaps'));
  const e3 = contentOf(markup, 'excerpt-E3', 'li');
  assert.match(e3, /Relied on by[\s\S]*href="#action-A2"[\s\S]*href="#action-A3"/);
  assert.match(e3, /Flagged in[\s\S]*href="#review-R1"/);
  const e1 = contentOf(markup, 'excerpt-E1', 'li');
  assert.doesNotMatch(e1, /Flagged in/);
});

test('evidence text is rendered as text, never as markup', () => {
  const hostile = '<img src=x onerror="alert(1)"> A valid trade licence copy must be on file.';
  const state = loadCustom({
    ...caseById('gaps'),
    id: 'hostile',
    excerpts: [{ id: 'E1', role: 'requirement', source: 'Policy <script>alert(2)</script>', text: hostile }],
  });
  const opened = run(state, { type: 'toggle-evidence', key: 'A1:0' });
  const markup = renderCase(opened) + renderChecklist(opened) + renderReview(opened);

  assert.equal(opened.plan.actions.length, 1);
  assert.doesNotMatch(markup, /<img|<script/i);
  assert.match(markup, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(markup, /Policy &lt;script&gt;/);
});
