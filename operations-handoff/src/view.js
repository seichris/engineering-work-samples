/**
 * Pure rendering: state in, HTML strings out. No DOM access, so the markup
 * (including its accessibility wiring) can be asserted in Node tests.
 *
 * Every interpolated value is escaped by the `html` tag. Evidence text is
 * data and is never treated as markup.
 */

import { approvalBlockers, phase, previewModel, progress } from './state.js';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ENTITIES[character]);
}

class SafeHtml {
  constructor(value) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

function toHtml(value) {
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(toHtml).join('');
  if (value === null || value === undefined || value === false || value === true) return '';
  return escapeHtml(value);
}

/** Tagged template that escapes every value unless it came from `html` itself. */
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((value, index) => {
    out += toHtml(value) + strings[index + 1];
  });
  return new SafeHtml(out);
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const ROLE_LABEL = { requirement: 'Requirement', submission: 'Vendor submission' };

const KIND_LABEL = {
  conflict: 'Conflicting requirements',
  'missing-evidence': 'Missing evidence',
  'unverified-citation': 'Unsupported proposal',
  'no-evidence': 'Nothing to propose',
};

const PHASE_LABEL = {
  empty: 'No case loaded',
  error: 'Case not loaded',
  nothing: 'Nothing to approve',
  draft: 'Draft',
  ready: 'Ready for approval',
  approved: 'Approved, not sent',
  simulated: 'Handoff simulated',
};

function clock(iso) {
  const label = new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return html`<time datetime="${iso}">${label}</time>`;
}

/* ───────────────────────────── Status ───────────────────────────── */

function phaseDetail(state, current) {
  const blockers = approvalBlockers(state);
  switch (current) {
    case 'empty':
      return 'Choose a synthetic case above and select Load case.';
    case 'error':
      return 'Nothing was proposed.';
    case 'nothing':
      return 'No action could be traced to evidence. See the review item below.';
    case 'draft':
      return `${plural(blockers.length, 'thing')} still ${blockers.length === 1 ? 'stands' : 'stand'} between this draft and approval.`;
    case 'ready':
      return 'Every item has your decision. Nothing is approved until you select Approve.';
    case 'approved':
      return html`Approved at ${clock(state.approval.at)}. Only the preview changed. Nothing was sent.`;
    case 'simulated':
      return html`Simulated at ${clock(state.handoff.at)}. No message, record or account was touched.`;
    default:
      return '';
  }
}

function steps(state) {
  const loaded = Boolean(state.plan);
  const counts = progress(state);
  const approved = Boolean(state.approval);
  const simulated = Boolean(state.handoff);
  const canApprove = loaded && approvalBlockers(state).length === 0;

  let review;
  if (!loaded) review = { detail: 'Waiting for a case', done: false, ready: false };
  else if (counts.reviewUnresolvable > 0) {
    review = { detail: 'Cannot be settled on this screen', done: false, ready: false, blocked: true };
  } else if (counts.reviewTotal === 0) review = { detail: 'None raised', done: true, ready: true };
  else {
    review = {
      detail: `${counts.reviewResolved} of ${counts.reviewTotal} decided`,
      done: counts.reviewResolved === counts.reviewTotal,
      ready: true,
    };
  }

  const list = [
    {
      name: 'Load case',
      done: loaded,
      ready: true,
      detail: loaded
        ? `${state.caseFile.caseRef}, ${plural(state.caseFile.excerpts.length, 'excerpt')}`
        : 'No case yet',
    },
    { name: 'Decide review items', ...review },
    {
      name: 'Decide each action',
      done: counts.actionTotal > 0 && counts.actionDecided === counts.actionTotal,
      ready: counts.actionTotal > 0,
      detail: !loaded
        ? 'Waiting for a case'
        : counts.actionTotal === 0
          ? 'No actions proposed'
          : `${counts.actionDecided} of ${counts.actionTotal} decided, ${counts.included} included`,
    },
    {
      name: 'Approve',
      done: approved,
      ready: canApprove,
      detail: approved ? html`Approved at ${clock(state.approval.at)}, preview only` : 'Not approved',
    },
    {
      name: 'Simulate handoff',
      done: simulated,
      ready: approved,
      detail: simulated ? html`Simulated at ${clock(state.handoff.at)}, nothing sent` : 'Not run',
    },
  ];

  const current = list.find((step) => !step.done && step.ready);
  return list.map((step) => ({
    ...step,
    current: step === current,
    stateLabel: step.done ? 'Done' : step.blocked ? 'Blocked' : step.ready ? 'To do' : 'Waiting',
  }));
}

export function renderStatus(state) {
  const current = phase(state);
  return html`
    <h2 id="status-heading" tabindex="-1">Status</h2>
    <p class="phase phase--${current}">
      <strong class="phase__label">${PHASE_LABEL[current]}</strong>
      <span class="phase__detail">${phaseDetail(state, current)}</span>
    </p>
    ${state.loadError ? html`<p class="alert" role="alert">${state.loadError}</p>` : ''}
    <ol class="steps" aria-label="Progress through this handoff">
      ${steps(state).map(
        (step) => html`
          <li class="step step--${step.stateLabel.toLowerCase().replace(' ', '-')}"${step.current ? html` aria-current="step"` : ''}>
            <span class="step__name">${step.name}</span>
            <span class="step__state">${step.stateLabel}</span>
            <span class="step__detail">${step.detail}</span>
          </li>`,
      )}
    </ol>`.toString();
}

/* ──────────────────────────── Case file ──────────────────────────── */

function renderExcerpt(excerpt, plan) {
  const usedBy = plan.usedBy[excerpt.id] ?? [];
  const flaggedIn = plan.reviewItems.filter((item) =>
    item.citations.some((citation) => citation.excerptId === excerpt.id),
  );
  return html`
    <li class="excerpt" id="excerpt-${excerpt.id}" tabindex="-1">
      <p class="excerpt__head">
        <span class="tag">${excerpt.id}</span>
        <span class="excerpt__source">${excerpt.source}</span>
        <span class="role role--${excerpt.role}">${ROLE_LABEL[excerpt.role]}</span>
      </p>
      <blockquote>${excerpt.text}</blockquote>
      <p class="excerpt__links">
        ${usedBy.length === 0
          ? 'Not relied on by any proposed action.'
          : html`Relied on by
              ${usedBy.map(
                (id, index) => html`${index > 0 ? ', ' : ''}<a href="#action-${id}">${id}</a>`,
              )}.`}
        ${flaggedIn.length === 0
          ? ''
          : html` Flagged in
              ${flaggedIn.map(
                (item, index) => html`${index > 0 ? ', ' : ''}<a href="#review-${item.id}">${item.id}</a>`,
              )}.`}
      </p>
    </li>`;
}

export function renderCase(state) {
  if (!state.plan) {
    return html`
      <h2 id="case-heading">Case file</h2>
      <p class="empty">No case loaded. The vendor details and evidence excerpts will appear here.</p>`.toString();
  }
  const { caseFile, plan } = state;
  return html`
    <h2 id="case-heading">Case file</h2>
    <dl class="facts">
      <div><dt>Case</dt><dd>${caseFile.caseRef}</dd></div>
      <div><dt>Vendor</dt><dd>${caseFile.vendor}</dd></div>
      <div><dt>Category</dt><dd>${caseFile.category}</dd></div>
      <div><dt>Customer</dt><dd>${caseFile.customer}</dd></div>
    </dl>
    <h3 id="evidence-heading">Evidence excerpts (${caseFile.excerpts.length})</h3>
    ${caseFile.excerpts.length === 0
      ? html`<p class="empty">This case has no evidence excerpts.</p>`
      : html`<ol class="excerpts">${caseFile.excerpts.map((excerpt) => renderExcerpt(excerpt, plan))}</ol>`}`.toString();
}

/* ─────────────────────────── Review items ─────────────────────────── */

function renderReviewItem(item, state) {
  const chosen = state.resolutions[item.id];
  const option = item.options.find((candidate) => candidate.id === chosen);
  const settled = Boolean(option);
  const status = item.options.length === 0 ? 'Blocking' : settled ? 'Decided' : 'Needs your decision';
  const statusClass = item.options.length === 0 ? 'blocked' : settled ? 'done' : 'open';
  return html`
    <li class="review review--${statusClass}" id="review-${item.id}" tabindex="-1">
      <div class="card__head">
        <h3><span class="tag">${item.id}</span> ${item.title}</h3>
        <p class="badge badge--${statusClass}">${status}</p>
      </div>
      <p class="review__kind">
        ${KIND_LABEL[item.kind]}${item.actionId
          ? html` · affects <a href="#action-${item.actionId}">${item.actionId}</a>`
          : ''}
      </p>
      <p>${item.detail}</p>
      ${item.citations.length === 0
        ? ''
        : html`<ul class="quotes">
            ${item.citations.map(
              (citation) => html`
                <li>
                  <a href="#excerpt-${citation.excerptId}">${citation.excerptId}</a>
                  <span class="quotes__source">${citation.source}</span>
                  <q>${citation.quote}</q>
                </li>`,
            )}
          </ul>`}
      ${item.claimed.length === 0
        ? ''
        : html`<ul class="quotes quotes--claimed">
            ${item.claimed.map(
              (claim) => html`
                <li>
                  <span class="quotes__source">Claimed quote, attributed to ${claim.excerptId}, not verified</span>
                  ${claim.quote ? html`<q>${claim.quote}</q>` : html`<em>No quote given.</em>`}
                </li>`,
            )}
          </ul>`}
      ${item.options.length === 0
        ? ''
        : html`<fieldset class="choices">
            <legend>Your decision for ${item.id}</legend>
            ${item.options.map(
              (candidate, index) => html`
                <label class="choice" for="resolve-${item.id}-${index}">
                  <input type="radio" name="resolve-${item.id}" id="resolve-${item.id}-${index}"
                    data-event="resolve" data-item-id="${item.id}" data-option-id="${candidate.id}"${candidate.id === chosen ? html` checked` : ''}>
                  <span>${candidate.label}</span>
                </label>`,
            )}
          </fieldset>`}
    </li>`;
}

export function renderReview(state) {
  if (!state.plan) {
    return html`
      <h2 id="review-heading" tabindex="-1">Review items</h2>
      <p class="empty">Nothing to review until a case is loaded.</p>`.toString();
  }
  const items = state.plan.reviewItems;
  const counts = progress(state);
  const open = counts.reviewTotal - counts.reviewResolved + counts.reviewUnresolvable;
  return html`
    <h2 id="review-heading" tabindex="-1">
      Review items <span class="count">${items.length === 0 ? 'none' : `${open} open of ${items.length}`}</span>
    </h2>
    ${items.length === 0
      ? html`<p class="empty empty--ok">
          No review items. Every proposed action traces to a quoted excerpt, and no two requirement sources
          disagree.
        </p>`
      : html`
          <p class="intro">
            Raised when sources disagree, when evidence is missing, or when a proposal cannot be traced to the
            evidence. Each one needs your decision before approval.
          </p>
          <ol class="cards">${items.map((item) => renderReviewItem(item, state))}</ol>`}`.toString();
}

/* ──────────────────────────── Checklist ──────────────────────────── */

function renderCitation(action, citation, index, state) {
  const key = `${action.id}:${index}`;
  const open = state.openEvidence.includes(key);
  const excerpt = state.caseFile.excerpts.find((candidate) => candidate.id === citation.excerptId);
  return html`
    <li>
      <button type="button" class="evidence-toggle" id="ev-btn-${action.id}-${index}"
        aria-expanded="${open ? 'true' : 'false'}" aria-controls="ev-panel-${action.id}-${index}"
        data-event="toggle-evidence" data-key="${key}">
        <span class="evidence-toggle__icon" aria-hidden="true"></span>
        Evidence ${citation.excerptId}: ${citation.source}
      </button>
      <div class="evidence-panel" id="ev-panel-${action.id}-${index}" role="group"
        aria-label="Excerpt ${citation.excerptId} relied on by ${action.id}"${open ? '' : html` hidden`}>
        <blockquote>${excerpt.text.slice(0, citation.start)}<mark>${excerpt.text.slice(citation.start, citation.end)}</mark>${excerpt.text.slice(citation.end)}</blockquote>
        <p class="evidence-panel__meta">
          ${ROLE_LABEL[citation.role]}. The highlighted sentence is what ${action.id} relies on.
          <a href="#excerpt-${citation.excerptId}">See ${citation.excerptId} in the case file</a>
        </p>
      </div>
    </li>`;
}

function renderAction(action, state) {
  const decision = state.decisions[action.id];
  const status = decision === 'include' ? 'Included' : decision === 'exclude' ? 'Left out' : 'Proposed, undecided';
  const statusClass = decision === 'include' ? 'done' : decision === 'exclude' ? 'muted' : 'open';
  const linked = state.plan.reviewItems.filter((item) => item.actionId === action.id);
  return html`
    <li class="action action--${statusClass}" id="action-${action.id}" tabindex="-1">
      <div class="card__head">
        <h3><span class="tag">${action.id}</span> ${action.title}</h3>
        <p class="badge badge--${statusClass}">${status}</p>
      </div>
      <p class="owner"><span class="owner__label">Owner</span> ${action.owner}</p>
      ${linked.map((item) => {
        const settled = Boolean(state.resolutions[item.id]);
        return html`<p class="flag flag--${settled ? 'done' : 'open'}">
          ${settled ? 'Review decided' : 'Needs review'}:
          <a href="#review-${item.id}">${item.id}, ${item.title}</a>
        </p>`;
      })}
      <p class="evidence-label" id="ev-label-${action.id}">Relied on</p>
      <ul class="evidence-list" aria-labelledby="ev-label-${action.id}">
        ${action.citations.map((citation, index) => renderCitation(action, citation, index, state))}
      </ul>
      <fieldset class="choices choices--inline">
        <legend>Your decision for ${action.id}</legend>
        <label class="choice" for="decision-${action.id}-include">
          <input type="radio" name="decision-${action.id}" id="decision-${action.id}-include"
            data-event="decide" data-action-id="${action.id}" data-decision="include"${decision === 'include' ? html` checked` : ''}>
          <span>Include in handoff</span>
        </label>
        <label class="choice" for="decision-${action.id}-exclude">
          <input type="radio" name="decision-${action.id}" id="decision-${action.id}-exclude"
            data-event="decide" data-action-id="${action.id}" data-decision="exclude"${decision === 'exclude' ? html` checked` : ''}>
          <span>Leave out</span>
        </label>
      </fieldset>
    </li>`;
}

export function renderChecklist(state) {
  if (!state.plan) {
    return html`
      <h2 id="checklist-heading">Proposed checklist</h2>
      <p class="empty">No proposal yet. Load a case to see proposed actions, each with an owner and its evidence.</p>`.toString();
  }
  const { actions, generator } = state.plan;
  return html`
    <h2 id="checklist-heading">
      Proposed checklist <span class="count">${plural(actions.length, 'action')}</span>
    </h2>
    <p class="generator">
      <span class="generator__label">Proposed by</span>
      <strong>${generator.label}</strong>
      <span>${generator.note}</span>
      <a href="#pipeline-heading">Where a production LLM would fit</a>
    </p>
    ${actions.length === 0
      ? html`<p class="empty">
          No action is proposed, because none could be traced to evidence in this case. Nothing is hidden: see
          the review items above.
        </p>`
      : html`<ol class="cards">${actions.map((action) => renderAction(action, state))}</ol>`}`.toString();
}

/* ────────────────────── Approval and preview ────────────────────── */

function renderPreviewBody(state) {
  const model = previewModel(state);
  return html`
    <h4>Actions by owner</h4>
    ${model.groups.length === 0
      ? html`<p class="empty">No action is included yet.</p>`
      : model.groups.map(
          (group) => html`
            <div class="owner-group">
              <h5>${group.owner}</h5>
              <ul>
                ${group.actions.map(
                  (action) => html`
                    <li>
                      <span class="tag">${action.id}</span> ${action.title}
                      <span class="refs">Evidence: ${action.evidenceIds.join(', ')}</span>
                    </li>`,
                )}
              </ul>
            </div>`,
        )}
    ${model.reviewDecisions.length + model.reviewOpen.length === 0
      ? ''
      : html`
          <h4>Review decisions</h4>
          <ul class="decisions">
            ${model.reviewDecisions.map(
              (decision) => html`
                <li>
                  <span class="tag">${decision.itemId}</span>
                  <span class="pill pill--${decision.outcome}">${decision.outcome === 'open' ? 'Carried forward as open' : 'Decided'}</span>
                  ${decision.summary}
                </li>`,
            )}
            ${model.reviewOpen.map(
              (item) => html`
                <li>
                  <span class="tag">${item.itemId}</span>
                  <span class="pill pill--pending">Not yet decided</span>
                  ${item.title}
                </li>`,
            )}
          </ul>`}
    ${model.undecided.length === 0
      ? ''
      : html`
          <h4>Not yet decided</h4>
          <ul>
            ${model.undecided.map((action) => html`<li><span class="tag">${action.id}</span> ${action.title}</li>`)}
          </ul>`}
    ${model.leftOut.length === 0
      ? ''
      : html`
          <h4>Left out by you</h4>
          <ul>
            ${model.leftOut.map((action) => html`<li><span class="tag">${action.id}</span> ${action.title}</li>`)}
          </ul>`}`;
}

function renderDeliveryLog(handoff) {
  const describe = (delivery) =>
    [
      delivery.actionIds.length > 0
        ? `${plural(delivery.actionIds.length, 'action')} (${delivery.actionIds.join(', ')})`
        : null,
      delivery.openItemIds.length > 0
        ? `${plural(delivery.openItemIds.length, 'open item')} (${delivery.openItemIds.join(', ')})`
        : null,
    ]
      .filter(Boolean)
      .join(' and ');
  return html`
    <h4 id="delivery-heading">Simulated delivery log</h4>
    <table class="log" aria-labelledby="delivery-heading">
      <thead>
        <tr><th scope="col">Owner</th><th scope="col">Would receive</th><th scope="col">Result</th></tr>
      </thead>
      <tbody>
        ${handoff.deliveries.map(
          (delivery) => html`
            <tr>
              <th scope="row">${delivery.owner}</th>
              <td>${describe(delivery)}</td>
              <td>Not sent (simulation)</td>
            </tr>`,
        )}
      </tbody>
    </table>
    ${handoff.unrouted.length === 0
      ? ''
      : html`<p>Stays with you, because no valid owner was proposed: ${handoff.unrouted.join(', ')}.</p>`}`;
}

export function renderApproval(state) {
  const current = phase(state);
  const heading = html`
    <h2 id="approval-heading">Approve and hand off</h2>
    <p class="intro">
      Approval is a deliberate step and it is yours. It only marks the preview below as approved in this
      browser tab.
    </p>`;

  if (!state.plan) {
    return html`${heading}
      <p class="empty">There is nothing to approve until a case is loaded.</p>`.toString();
  }

  const blockers = approvalBlockers(state);
  const model = previewModel(state);
  const counts = progress(state);
  const carried = model.reviewDecisions.filter((decision) => decision.outcome === 'open').length;

  let controls;
  if (current === 'simulated') {
    controls = html`
      <div class="controls">
        <button type="button" id="withdraw-btn" class="button" data-event="withdraw">
          Withdraw approval and reopen the draft
        </button>
      </div>`;
  } else if (current === 'approved') {
    controls = html`
      <div class="controls">
        <button type="button" id="simulate-btn" class="button button--primary" data-event="simulate">
          Simulate handoff (nothing is sent)
        </button>
        <button type="button" id="withdraw-btn" class="button" data-event="withdraw">Withdraw approval</button>
      </div>`;
  } else if (blockers.length > 0) {
    controls = html`
      <div class="blockers" id="approval-blockers" tabindex="-1">
        <h3>Before you can approve</h3>
        <ul>
          ${blockers.map((blocker) => html`<li><a href="${blocker.href}">${blocker.message}</a></li>`)}
        </ul>
      </div>
      <div class="controls">
        <button type="button" id="approve-btn" class="button button--primary" data-event="approve"
          aria-disabled="true" aria-describedby="approval-blockers">
          Approve handoff (preview only)
        </button>
      </div>`;
  } else {
    controls = html`
      <p class="ready" id="approval-ready">
        Ready. You would approve ${plural(counts.included, 'action')} for ${plural(model.groups.length, 'owner')}${carried > 0 ? `, with ${plural(carried, 'open item')} carried forward` : ''}.
      </p>
      <div class="controls">
        <button type="button" id="approve-btn" class="button button--primary" data-event="approve"
          aria-describedby="approval-ready">
          Approve handoff (preview only)
        </button>
      </div>`;
  }

  let previewStatus;
  if (current === 'simulated') {
    previewStatus = html`<strong>Handoff simulated.</strong> Simulated at ${clock(state.handoff.at)}. No message was
      sent and no record was changed.`;
  } else if (current === 'approved') {
    previewStatus = html`<strong>Approved, not sent.</strong> Approved at ${clock(state.approval.at)} by
      ${state.approval.by}. The approval exists only on this page.`;
  } else {
    previewStatus = html`<strong>Draft, not approved.</strong> This is what each owner would receive if you
      approved now.`;
  }
  const previewClass = current === 'simulated' || current === 'approved' ? current : 'draft';

  return html`${heading}${controls}
    <section class="preview preview--${previewClass}" aria-labelledby="preview-heading">
      <h3 id="preview-heading">Handoff preview</h3>
      <p class="preview__status" id="preview-status" tabindex="-1">${previewStatus}</p>
      ${renderPreviewBody(state)}
      ${state.handoff ? renderDeliveryLog(state.handoff) : ''}
    </section>`.toString();
}

/** One HTML string per screen region, keyed by the region's element id suffix. */
export function renderAll(state) {
  return {
    status: renderStatus(state),
    case: renderCase(state),
    review: renderReview(state),
    checklist: renderChecklist(state),
    approval: renderApproval(state),
  };
}
