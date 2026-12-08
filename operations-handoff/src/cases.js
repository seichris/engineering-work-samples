/**
 * Synthetic demo cases.
 *
 * Every vendor, reference, figure and role below is invented for this work
 * sample. No real company, person, licence or record is used, and nothing here
 * is loaded from or written to any system.
 *
 * A case file is the only input the screen has:
 *   owners    the customer's role list; an action may only be assigned to one of these
 *   excerpts  short evidence passages, each either a `requirement` (what the
 *             customer's own documents ask for) or a `submission` (what the
 *             vendor supplied)
 *   proposer  which proposer in ./proposer.js drafts the checklist
 */

export const OWNERS = Object.freeze([
  'Procurement lead',
  'Finance, accounts payable',
  'Contracts manager',
  'Compliance officer',
]);

const requirement = (id, source, text) => ({ id, role: 'requirement', source, text });
const submission = (id, source, text) => ({ id, role: 'submission', source, text });

const licencePolicy = requirement(
  'E1',
  'Procurement policy, section 4.2',
  'A valid trade licence copy must be on file before a purchase order is raised for a new vendor. The licence must have at least 90 days left at onboarding.',
);

const intakeForm = (extra = '') =>
  submission(
    'E2',
    'Vendor intake form, submitted pack',
    `Trade licence number DEMO-TL-48213, expiry 14 Feb 2027, copy attached. Bank confirmation letter attached. Goods-in-transit insurance certificate attached, cover AED 750,000.${extra}`,
  );

const financeNote = requirement(
  'E3',
  'Finance accounts-payable note',
  'Bank details for a new vendor must be verified by call-back to a number already on file before the first payment. Payment terms for new vendors are 30 days net.',
);

const contractDraft = (days) =>
  requirement('E4', 'Supply contract draft, clause 7', `Payment terms are ${days} days from the invoice date.`);

const foodChecklist = requirement(
  'E5',
  'Food-handling compliance checklist',
  'Carriers of chilled goods must provide a current food-safety certificate before the first delivery.',
);

const insuranceStandard = requirement(
  'E6',
  'Risk and insurance standard',
  'Goods-in-transit insurance of at least AED 500,000 is required for carriers.',
);

const shared = {
  vendor: 'Coldline Demo Freight LLC (fictional)',
  category: 'Chilled-goods carrier',
  customer: 'Mock grocery-delivery operator, Dubai (fictional)',
  owners: OWNERS,
};

export const CASES = Object.freeze([
  {
    ...shared,
    id: 'gaps',
    caseRef: 'VND-DEMO-0142',
    label: 'Vendor pack with a conflict and a missing certificate',
    summary:
      'Two sources state different payment terms, and the pack has no food-safety certificate. Expect two review items.',
    proposer: 'rules',
    excerpts: [licencePolicy, intakeForm(), financeNote, contractDraft(45), foodChecklist, insuranceStandard],
  },
  {
    ...shared,
    id: 'complete',
    caseRef: 'VND-DEMO-0143',
    label: 'Complete vendor pack',
    summary: 'Every requirement has matching evidence and the sources agree. Expect no review items.',
    proposer: 'rules',
    excerpts: [
      licencePolicy,
      intakeForm(' Food-safety certificate attached, valid to 30 Sep 2027.'),
      financeNote,
      contractDraft(30),
      foodChecklist,
      insuranceStandard,
    ],
  },
  {
    ...shared,
    id: 'no-evidence',
    caseRef: 'VND-DEMO-0144',
    label: 'Case opened with no evidence attached',
    summary: 'The case has no excerpts at all. Expect nothing to be proposed and approval to stay blocked.',
    proposer: 'rules',
    excerpts: [],
  },
  {
    ...shared,
    id: 'proposer-fault',
    caseRef: 'VND-DEMO-0145',
    label: 'Proposer fault: a quote that is not in the evidence',
    summary:
      'A complete pack, but the proposer adds one action whose quote appears in no excerpt. Expect it to be withheld.',
    proposer: 'rules-with-injected-fault',
    excerpts: [
      licencePolicy,
      intakeForm(' Food-safety certificate attached, valid to 30 Sep 2027.'),
      financeNote,
      contractDraft(30),
      foodChecklist,
      insuranceStandard,
    ],
  },
]);
