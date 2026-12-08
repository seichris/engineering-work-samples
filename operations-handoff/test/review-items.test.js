import assert from 'node:assert/strict';
import test from 'node:test';

import { buildPlan, CaseFileError } from '../src/plan.js';
import { PROPOSERS } from '../src/proposer.js';
import { approvalBlockers, phase } from '../src/state.js';
import { renderChecklist, renderReview, renderStatus } from '../src/view.js';
import { caseById, contentOf, loadCase, loadCustom } from './helpers.js';

const plan = (caseFile) => buildPlan(caseFile, PROPOSERS.rules);
const kinds = (result) => result.reviewItems.map((item) => item.kind);

test('conflicting payment terms raise one review item that cites both sources and chooses neither', () => {
  const result = plan(caseById('gaps'));
  const conflicts = result.reviewItems.filter((item) => item.kind === 'conflict');
  assert.equal(conflicts.length, 1);

  const [conflict] = conflicts;
  assert.equal(conflict.title, 'Sources disagree: 30 days vs 45 days');
  assert.equal(conflict.actionId, 'A3');
  assert.deepEqual(
    conflict.citations.map((citation) => [citation.excerptId, citation.value, citation.quote]),
    [
      ['E3', '30 days', 'Payment terms for new vendors are 30 days net.'],
      ['E4', '45 days', 'Payment terms are 45 days from the invoice date.'],
    ],
  );
  assert.deepEqual(
    conflict.options.map((option) => [option.id, option.outcome]),
    [
      ['use-1', 'decided'],
      ['use-2', 'decided'],
      ['escalate', 'open'],
    ],
  );
  assert.match(conflict.options[0].label, /Use 30 days, as stated in E3/);
  assert.match(conflict.options[1].label, /Use 45 days, as stated in E4/);
  // The action itself stays neutral: it does not carry either figure.
  assert.doesNotMatch(result.actions.find((action) => action.id === 'A3').title, /\d+ days/);
});

test('sources that agree raise no conflict', () => {
  assert.deepEqual(kinds(plan(caseById('complete'))), []);
});

test('correcting the contract draft removes the conflict and nothing else', () => {
  const corrected = caseById('gaps');
  corrected.excerpts.find((excerpt) => excerpt.id === 'E4').text = 'Payment terms are 30 days from the invoice date.';
  assert.deepEqual(kinds(plan(corrected)), ['missing-evidence']);
});

test('a third source with a third figure joins the same conflict instead of raising a second one', () => {
  const threeWay = caseById('gaps');
  threeWay.excerpts.push({
    id: 'E7',
    role: 'requirement',
    source: 'Regional addendum',
    text: 'Payment terms are 60 days for chilled-goods carriers.',
  });
  const conflicts = plan(threeWay).reviewItems.filter((item) => item.kind === 'conflict');
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].title, 'Sources disagree: 30 days vs 45 days vs 60 days');
  assert.deepEqual(conflicts[0].options.map((option) => option.id), ['use-1', 'use-2', 'use-3', 'escalate']);
});

test('a required document with no vendor submission raises a missing-evidence item citing the requirement', () => {
  const result = plan(caseById('gaps'));
  const missing = result.reviewItems.filter((item) => item.kind === 'missing-evidence');
  assert.equal(missing.length, 1);

  const [item] = missing;
  assert.equal(item.title, 'Missing evidence: food-safety certificate');
  assert.equal(item.actionId, 'A4');
  assert.match(item.detail, /E5 asks for it, but no vendor submission in this case shows a food-safety certificate/);
  assert.deepEqual(item.citations.map((citation) => citation.excerptId), ['E5']);
  assert.deepEqual(item.options.map((option) => [option.id, option.outcome]), [
    ['prerequisite', 'decided'],
    ['open-gap', 'open'],
  ]);
  // The action is still proposed, worded as a request, so the gap is not silently dropped.
  assert.equal(result.actions.find((action) => action.id === 'A4').title, 'Request the food-safety certificate from the vendor');
});

test('supplying the certificate clears the missing-evidence item', () => {
  const supplied = caseById('gaps');
  supplied.excerpts.find((excerpt) => excerpt.id === 'E2').text += ' Food-safety certificate attached, valid to 30 Sep 2027.';
  assert.deepEqual(kinds(plan(supplied)), ['conflict']);
});

test('removing the vendor pack raises a missing-evidence item for every document it carried', () => {
  const withoutPack = caseById('gaps');
  withoutPack.excerpts = withoutPack.excerpts.filter((excerpt) => excerpt.id !== 'E2');
  const result = plan(withoutPack);
  assert.deepEqual(
    result.reviewItems.map((item) => [item.kind, item.actionId]),
    [
      ['missing-evidence', 'A1'],
      ['missing-evidence', 'A2'],
      ['conflict', 'A3'],
      ['missing-evidence', 'A4'],
      ['missing-evidence', 'A5'],
    ],
  );
});

test('a case with no excerpts proposes nothing, says so in a blocking review item, and cannot be approved', () => {
  const state = loadCase('no-evidence');
  assert.deepEqual(state.plan.actions, []);
  assert.deepEqual(kinds(state.plan), ['no-evidence']);
  assert.deepEqual(state.plan.reviewItems[0].options, []);
  assert.equal(phase(state), 'nothing');
  assert.deepEqual(approvalBlockers(state).map((blocker) => blocker.code), ['no-actions']);

  const review = renderReview(state);
  assert.match(review, /No evidence in this case/);
  assert.match(review, />Blocking</);
  assert.doesNotMatch(review, /type="radio"/);
  assert.match(renderChecklist(state), /No action is proposed/);
  assert.match(renderStatus(state), /Nothing to approve/);
});

test('excerpts that state no recognised requirement propose nothing and say a person must read the case', () => {
  const state = loadCustom({
    ...caseById('gaps'),
    id: 'unrecognised',
    excerpts: [
      { id: 'E1', role: 'submission', source: 'Vendor cover note', text: 'We look forward to working with you.' },
    ],
  });
  assert.deepEqual(state.plan.actions, []);
  assert.equal(state.plan.reviewItems[0].title, 'No requirement found in the evidence');
  assert.match(state.plan.reviewItems[0].detail, /needs a person to read the case/);
});

test('a malformed case file is rejected whole', () => {
  const base = caseById('gaps');
  const broken = [
    [{ ...base, excerpts: [base.excerpts[0], { ...base.excerpts[1], id: 'E1' }] }, /E1 is used more than once/],
    [{ ...base, excerpts: [{ ...base.excerpts[0], text: '  ' }] }, /E1 has no text/],
    [{ ...base, excerpts: [{ ...base.excerpts[0], role: 'rumour' }] }, /not marked as a requirement or a vendor submission/],
    [{ ...base, excerpts: [{ role: 'requirement', source: 'x', text: 'y' }] }, /Excerpt 1 has no id/],
    [{ ...base, excerpts: undefined }, /no list of evidence excerpts/],
    [{ ...base, owners: [] }, /no owner roles/],
  ];
  for (const [caseFile, message] of broken) {
    assert.throws(() => plan(caseFile), (error) => error instanceof CaseFileError && message.test(error.message));

    const state = loadCustom({ ...caseFile, id: 'broken' });
    assert.equal(state.plan, null);
    assert.match(state.loadError, message);
    assert.equal(phase(state), 'error');
    assert.match(renderStatus(state), /role="alert"/);
  }
});

test('a failing or unknown proposer leaves the screen empty with an explanation', () => {
  const state = loadCustom({ ...caseById('gaps'), id: 'bad-proposer', proposer: 'not-a-proposer' });
  assert.equal(state.plan, null);
  assert.match(state.loadError, /unknown proposer/);
  assert.match(state.notice, /Nothing was proposed/);

  const unknownCase = loadCase('does-not-exist');
  assert.equal(unknownCase.plan, null);
  assert.match(unknownCase.loadError, /no case with the id/);
});

test('review items are shown with their sources, the affected action and a decision control', () => {
  const state = loadCase('gaps');
  const markup = renderReview(state);

  const conflict = contentOf(markup, 'review-R1', 'fieldset');
  assert.match(conflict, /Sources disagree: 30 days vs 45 days/);
  assert.match(conflict, /Needs your decision/);
  assert.match(conflict, /href="#action-A3"/);
  assert.match(conflict, /href="#excerpt-E3"[\s\S]*Payment terms for new vendors are 30 days net\./);
  assert.match(conflict, /href="#excerpt-E4"[\s\S]*Payment terms are 45 days from the invoice date\./);
  assert.match(conflict, /<legend>Your decision for R1<\/legend>/);
  assert.equal((conflict.match(/type="radio"/g) ?? []).length, 3);
  assert.doesNotMatch(conflict, /\schecked/);

  assert.match(contentOf(markup, 'review-R2', 'fieldset'), /Missing evidence: food-safety certificate/);

  // The affected actions point back at their review items.
  const checklist = renderChecklist(state);
  assert.match(contentOf(checklist, 'action-A3', 'fieldset'), /Needs review:[\s\S]*href="#review-R1"/);
  assert.match(contentOf(checklist, 'action-A4', 'fieldset'), /Needs review:[\s\S]*href="#review-R2"/);
  assert.doesNotMatch(contentOf(checklist, 'action-A1', 'fieldset'), /Needs review/);
});
