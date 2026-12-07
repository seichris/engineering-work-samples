/**
 * Proposers: the step that reads the evidence and drafts actions.
 *
 * ┌─────────────────────────── PRODUCTION LLM SEAM ───────────────────────────┐
 * │ This file is the one place a production LLM call would go.                │
 * │                                                                           │
 * │ A proposer is `{ info, propose(caseFile) }`. `propose` returns            │
 * │   { actions: [{ title, owner, expectsDocument?, citations: [              │
 * │       { excerptId, quote, value? } ] }] }                                 │
 * │                                                                           │
 * │ Today `rulesProposer` fills that shape with deterministic keyword rules.  │
 * │ In production an LLM would be prompted with the excerpts and asked for    │
 * │ the same JSON. Nothing downstream changes: ./plan.js does not trust the   │
 * │ proposer, so a model's output would pass the same owner and citation      │
 * │ checks before it could reach the screen, and approval stays human.        │
 * └───────────────────────────────────────────────────────────────────────────┘
 *
 * `rulesProposer` is NOT an AI model. It only recognises the topics listed in
 * TOPICS, in English, phrased roughly as they are in the synthetic cases.
 */

const TOPICS = [
  {
    match: /trade licen[cs]e/i,
    owner: 'Procurement lead',
    expectsDocument: 'trade licence copy',
    title: 'Check the trade licence copy and its expiry date',
    titleIfMissing: 'Request the trade licence copy from the vendor',
  },
  {
    match: /bank (?:details|confirmation letter)/i,
    owner: 'Finance, accounts payable',
    expectsDocument: 'bank confirmation letter',
    title: 'Verify bank details by call-back before the first payment',
    titleIfMissing: 'Request a bank confirmation letter, then verify by call-back',
  },
  {
    match: /payment terms/i,
    value: /\b\d+ days\b/i,
    owner: 'Contracts manager',
    title: 'Record the agreed payment terms in the vendor record and contract',
  },
  {
    match: /food-safety certificate/i,
    owner: 'Compliance officer',
    expectsDocument: 'food-safety certificate',
    title: 'Check the food-safety certificate is current',
    titleIfMissing: 'Request the food-safety certificate from the vendor',
  },
  {
    match: /goods-in-transit insurance/i,
    owner: 'Compliance officer',
    expectsDocument: 'goods-in-transit insurance certificate',
    title: 'Check goods-in-transit cover against the required minimum',
    titleIfMissing: 'Request the goods-in-transit insurance certificate',
  },
];

/** Whole sentences, so a citation quotes a readable passage rather than a keyword. */
const sentences = (text) => text.split(/(?<=[.!?])\s+/).filter(Boolean);

export const rulesProposer = {
  info: {
    id: 'rules',
    label: 'Local keyword rules',
    isModel: false,
    note: 'Deterministic and local. Not an AI model.',
  },
  propose(caseFile) {
    const actions = [];
    for (const topic of TOPICS) {
      const citations = [];
      let asked = false;
      let supplied = false;
      for (const excerpt of caseFile.excerpts) {
        for (const sentence of sentences(excerpt.text)) {
          if (!topic.match.test(sentence)) continue;
          const citation = { excerptId: excerpt.id, quote: sentence };
          const value = topic.value?.exec(sentence)?.[0];
          if (value) citation.value = value;
          citations.push(citation);
          if (excerpt.role === 'requirement') asked = true;
          else supplied = true;
        }
      }
      // No requirement mentions the topic, so there is nothing to propose for it.
      if (!asked) continue;
      const action = {
        title: supplied || !topic.titleIfMissing ? topic.title : topic.titleIfMissing,
        owner: topic.owner,
        citations,
      };
      if (topic.expectsDocument) action.expectsDocument = topic.expectsDocument;
      actions.push(action);
    }
    return { actions };
  },
};

/**
 * Demo-only fault injection. It stands in for the failure a real model can
 * produce: a confident action backed by a quote that is in no excerpt.
 */
export const faultInjectedProposer = {
  info: {
    id: 'rules-with-injected-fault',
    label: 'Local keyword rules, plus one injected fault',
    isModel: false,
    note: 'Deterministic and local. One action with a made-up quote is added on purpose.',
  },
  propose(caseFile) {
    const { actions } = rulesProposer.propose(caseFile);
    return {
      actions: [
        ...actions,
        {
          title: 'Waive the food-safety certificate for this vendor',
          owner: 'Compliance officer',
          citations: [
            {
              excerptId: 'E5',
              quote: 'Carriers with fewer than five vehicles are exempt from certification.',
            },
          ],
        },
      ],
    };
  },
};

export const PROPOSERS = Object.freeze({
  [rulesProposer.info.id]: rulesProposer,
  [faultInjectedProposer.info.id]: faultInjectedProposer,
});
