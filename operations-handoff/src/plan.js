/**
 * Turns a proposer's output into the plan the screen is allowed to show.
 *
 * Nothing here trusts the proposer. Whatever drafted the proposal (the local
 * rules today, an LLM in production) goes through the same deterministic gate:
 *
 *   1. an action must name an owner from the customer's role list;
 *   2. every citation must point at an excerpt in this case and quote text
 *      that is literally present in it;
 *   3. requirement sources that state different values, and documents a
 *      requirement asks for that no vendor submission shows, become review
 *      items instead of being smoothed over.
 *
 * An action that fails 1 or 2 never reaches the checklist. It is withheld and
 * shown as a review item so the gap is visible rather than silent.
 */

const ROLES = ['requirement', 'submission'];

export class CaseFileError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CaseFileError';
  }
}

export function validateCaseFile(caseFile) {
  if (!caseFile || typeof caseFile !== 'object') {
    throw new CaseFileError('The case file is empty or unreadable.');
  }
  if (!Array.isArray(caseFile.owners) || caseFile.owners.length === 0) {
    throw new CaseFileError('The case file has no owner roles to assign actions to.');
  }
  if (!Array.isArray(caseFile.excerpts)) {
    throw new CaseFileError('The case file has no list of evidence excerpts.');
  }
  const seen = new Set();
  caseFile.excerpts.forEach((excerpt, index) => {
    if (!excerpt || typeof excerpt.id !== 'string' || excerpt.id === '') {
      throw new CaseFileError(`Excerpt ${index + 1} has no id.`);
    }
    if (seen.has(excerpt.id)) {
      throw new CaseFileError(`Excerpt id ${excerpt.id} is used more than once.`);
    }
    seen.add(excerpt.id);
    if (typeof excerpt.text !== 'string' || excerpt.text.trim() === '') {
      throw new CaseFileError(`Excerpt ${excerpt.id} has no text.`);
    }
    if (!ROLES.includes(excerpt.role)) {
      throw new CaseFileError(`Excerpt ${excerpt.id} is not marked as a requirement or a vendor submission.`);
    }
  });
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const isText = (value) => typeof value === 'string' && value.trim() !== '';
const idList = (citations) => [...new Set(citations.map((citation) => citation.excerptId))].join(', ');

/** Why a proposed action cannot be shown as-is, or null when it checks out. */
function findProblem(candidate, caseFile, excerpts) {
  if (!candidate || typeof candidate !== 'object') return 'It is not a readable action.';
  if (!isText(candidate.title)) return 'It has no title.';
  if (!isText(candidate.owner)) return 'It names no owner.';
  if (!caseFile.owners.includes(candidate.owner)) {
    return `It names an owner (“${candidate.owner}”) that is not in this customer's role list.`;
  }
  if (!Array.isArray(candidate.citations) || candidate.citations.length === 0) {
    return 'It cites no evidence.';
  }
  for (const citation of candidate.citations) {
    const excerpt = excerpts.get(citation?.excerptId);
    if (!excerpt) return `It cites ${String(citation?.excerptId)}, which is not in this case.`;
    if (!isText(citation.quote)) return `It cites ${excerpt.id} without quoting any text.`;
    if (!excerpt.text.includes(citation.quote)) {
      return `It quotes text that does not appear in ${excerpt.id}.`;
    }
    if (citation.value !== undefined && !(isText(citation.value) && citation.quote.includes(citation.value))) {
      return `It claims a value (“${String(citation.value)}”) that is not in the text it quotes from ${excerpt.id}.`;
    }
  }
  return null;
}

function resolveCitation(excerpts, citation) {
  const excerpt = excerpts.get(citation.excerptId);
  const start = excerpt.text.indexOf(citation.quote);
  return {
    excerptId: excerpt.id,
    source: excerpt.source,
    role: excerpt.role,
    quote: citation.quote,
    start,
    end: start + citation.quote.length,
    ...(citation.value === undefined ? {} : { value: citation.value }),
  };
}

function conflictFor(action) {
  const stated = action.citations.filter((citation) => citation.role === 'requirement' && citation.value);
  const groups = new Map();
  for (const citation of stated) {
    const key = citation.value.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!groups.has(key)) groups.set(key, { value: citation.value, citations: [] });
    groups.get(key).citations.push(citation);
  }
  if (groups.size < 2) return null;

  const sides = [...groups.values()];
  const values = sides.map((side) => side.value).join(' vs ');
  return {
    kind: 'conflict',
    actionId: action.id,
    owner: action.owner,
    title: `Sources disagree: ${values}`,
    detail: `${plural(stated.length, 'requirement source')} state different values for “${action.title}”. Nothing was chosen for you.`,
    citations: stated,
    claimed: [],
    options: [
      ...sides.map((side, index) => {
        const others = sides.filter((other) => other !== side).flatMap((other) => other.citations);
        return {
          id: `use-${index + 1}`,
          outcome: 'decided',
          label: `Use ${side.value}, as stated in ${idList(side.citations)}`,
          summary: `${action.id}: use ${side.value}, per ${idList(side.citations)}. ${idList(others)} states otherwise and needs correcting.`,
        };
      }),
      {
        id: 'escalate',
        outcome: 'open',
        label: `Escalate to ${action.owner} as an open question`,
        summary: `Open question for ${action.owner} on ${action.id}: sources disagree (${values}).`,
      },
    ],
  };
}

function missingEvidenceFor(action) {
  if (!action.expectsDocument) return null;
  if (action.citations.some((citation) => citation.role === 'submission')) return null;
  const asking = action.citations.filter((citation) => citation.role === 'requirement');
  const ids = idList(asking);
  return {
    kind: 'missing-evidence',
    actionId: action.id,
    owner: action.owner,
    title: `Missing evidence: ${action.expectsDocument}`,
    detail: `${ids} asks for it, but no vendor submission in this case shows a ${action.expectsDocument}.`,
    citations: asking,
    claimed: [],
    options: [
      {
        id: 'prerequisite',
        outcome: 'decided',
        label: 'Keep the request and make it a prerequisite for go-live',
        summary: `${action.id}: the ${action.expectsDocument} must be received and checked before go-live.`,
      },
      {
        id: 'open-gap',
        outcome: 'open',
        label: `Hand off as an open gap for ${action.owner} to decide`,
        summary: `Open gap for ${action.owner} on ${action.id}: no ${action.expectsDocument} in the pack, required by ${ids}.`,
      },
    ],
  };
}

function withheldItem(candidate, problem, caseFile) {
  const title = isText(candidate?.title) ? candidate.title : 'Untitled proposal';
  const owner = caseFile.owners.includes(candidate?.owner) ? candidate.owner : null;
  const claimed = (Array.isArray(candidate?.citations) ? candidate.citations : []).map((citation) => ({
    excerptId: String(citation?.excerptId ?? 'no excerpt'),
    quote: isText(citation?.quote) ? citation.quote : '',
  }));
  return {
    kind: 'unverified-citation',
    actionId: null,
    owner,
    title: `Unsupported proposal withheld: ${title}`,
    detail: `${problem} It was kept out of the checklist.`,
    citations: [],
    claimed,
    options: [
      {
        id: 'discard',
        outcome: 'decided',
        label: 'Discard this proposal',
        summary: `Discarded the unsupported proposal “${title}”.`,
      },
      {
        id: 'manual-check',
        outcome: 'open',
        label: owner ? `Flag it for a manual check by ${owner}` : 'Flag it for a manual check, owner to be assigned',
        summary: `Unverified proposal for ${owner ?? 'an owner to be assigned'} to check by hand: “${title}”. No supporting evidence was found.`,
      },
    ],
  };
}

function nothingProposedItem(caseFile) {
  const empty = caseFile.excerpts.length === 0;
  return {
    kind: 'no-evidence',
    actionId: null,
    owner: null,
    title: empty ? 'No evidence in this case' : 'No requirement found in the evidence',
    detail: empty
      ? 'The case has no evidence excerpts, so no action can be traced to a source and nothing was proposed. Attach evidence to the case and load it again.'
      : 'None of the excerpts states a requirement this proposer recognises, so nothing was proposed. This needs a person to read the case.',
    citations: [],
    claimed: [],
    options: [],
  };
}

/**
 * @param caseFile see ./cases.js
 * @param proposer `{ info, propose(caseFile) }`, see ./proposer.js
 * @returns `{ generator, actions, reviewItems, usedBy }`. Every action in
 *   `actions` has an owner and at least one citation whose offsets point at
 *   the quoted text inside the cited excerpt.
 */
export function buildPlan(caseFile, proposer) {
  validateCaseFile(caseFile);
  const excerpts = new Map(caseFile.excerpts.map((excerpt) => [excerpt.id, excerpt]));

  const proposal = proposer.propose(caseFile);
  const candidates = Array.isArray(proposal?.actions) ? proposal.actions : [];

  const actions = [];
  const withheld = [];
  for (const candidate of candidates) {
    const problem = findProblem(candidate, caseFile, excerpts);
    if (problem) {
      withheld.push({ candidate, problem });
      continue;
    }
    actions.push({
      id: `A${actions.length + 1}`,
      title: candidate.title,
      owner: candidate.owner,
      expectsDocument: isText(candidate.expectsDocument) ? candidate.expectsDocument : null,
      citations: candidate.citations.map((citation) => resolveCitation(excerpts, citation)),
    });
  }

  const reviewItems = [];
  const raise = (item) => {
    if (item) reviewItems.push({ id: `R${reviewItems.length + 1}`, ...item });
  };
  for (const action of actions) {
    raise(conflictFor(action));
    raise(missingEvidenceFor(action));
  }
  for (const { candidate, problem } of withheld) raise(withheldItem(candidate, problem, caseFile));
  if (actions.length === 0 && withheld.length === 0) raise(nothingProposedItem(caseFile));

  const usedBy = {};
  for (const action of actions) {
    for (const citation of action.citations) {
      const ids = (usedBy[citation.excerptId] ??= []);
      if (!ids.includes(action.id)) ids.push(action.id);
    }
  }

  return { generator: proposer.info, actions, reviewItems, usedBy };
}
