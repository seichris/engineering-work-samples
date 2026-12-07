import { CASE_STATUS_LABEL, SOURCE_LABEL, formatMinor, formatUtcTime } from '../domain/format';
import { createInitialState, ingest } from '../domain/ingest';
import { proposeCaseUpdate } from '../domain/proposals';
import {
  DISMISS_REASONS,
  acknowledgeAnomaly,
  approveProposal,
  dismissProposal,
  idConflicts,
  isDismissReason,
  openIdConflicts,
  openItems,
} from '../domain/review';
import type { ActionResult } from '../domain/review';
import type {
  CaseRecord,
  Decision,
  FeedEvent,
  FieldChange,
  LogEntry,
  QuarantineReason,
  QueueItem,
  ReviewState,
} from '../domain/types';
import { SYNTHETIC_CASES } from '../fixtures/cases';
import { SCENARIOS } from '../fixtures/feeds';
import type { Scenario } from '../fixtures/feeds';
import { html } from './html';
import type { SafeHtml } from './html';

export interface DashboardOptions {
  /** Clock used to timestamp operator actions. Injected so tests are stable. */
  now?: () => string;
  scenarios?: readonly Scenario[];
  cases?: readonly CaseRecord[];
}

interface UiState {
  scenario: Scenario;
  review: ReviewState;
  /** How many of the scenario's deliveries have been received so far. */
  received: number;
  selectedDeliveryId: number | null;
  dismissReasonMissing: boolean;
}

const QUARANTINE_LABEL: Record<QuarantineReason, string> = {
  malformed: 'unreadable',
  unsupported_type: 'unsupported type',
  unknown_account: 'unknown account',
  event_id_conflict: 'event ID conflict',
};

const ITEM_STATUS_LABEL: Record<QueueItem['status'], string> = {
  pending: 'Pending review',
  approved: 'Approved',
  dismissed: 'Dismissed',
  superseded: 'Superseded',
  needs_attention: 'Needs attention',
  acknowledged: 'Reviewed',
};

function decisionLabel(decision: Decision): string {
  if (decision.outcome === 'accepted') return 'Accepted';
  if (decision.outcome === 'ignored') return `Ignored: ${decision.reason}`;
  return `Quarantined: ${QUARANTINE_LABEL[decision.reason]}`;
}

function decisionBadge(decision: Decision): SafeHtml {
  return html`<span class="badge badge--${decision.outcome}">${decisionLabel(decision)}</span>`;
}

/** A pending proposal whose event ID is disputed is shown as on hold. */
function statusChip(review: ReviewState, item: QueueItem): SafeHtml {
  if (item.kind === 'proposal' && item.status === 'pending' && openIdConflicts(review, item.deliveryId).length > 0) {
    return html`<span class="chip chip--held">On hold: ID disputed</span>`;
  }
  return html`<span class="chip chip--${item.status}">${ITEM_STATUS_LABEL[item.status]}</span>`;
}

function describeEvent(event: FeedEvent): string {
  if (event.type === 'balance_reported') {
    return `Balance reported ${formatMinor(event.payload.outstandingMinor)}`;
  }
  return `Dispute ${event.payload.disputeReference} ${event.payload.disputeStatus}`;
}

/** Best-effort label for input that failed validation. Display only. */
function rawText(raw: unknown, field: string): string | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = (raw as Record<string, unknown>)[field];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function describeEntry(entry: LogEntry): string {
  if (entry.event) {
    return `${SOURCE_LABEL[entry.event.source]} · ${entry.event.accountId} · ${describeEvent(entry.event)}`;
  }
  const eventId = rawText(entry.delivery.raw, 'eventId');
  return eventId ? `Event ${eventId} could not be processed` : 'Event could not be processed';
}

function loadScenario(scenario: Scenario, cases: readonly CaseRecord[], received: number): UiState {
  const review = scenario.deliveries.slice(0, received).reduce(ingest, createInitialState(cases));
  return { scenario, review, received, selectedDeliveryId: null, dismissReasonMissing: false };
}

function renderControls(ui: UiState, scenarios: readonly Scenario[]): SafeHtml {
  const total = ui.scenario.deliveries.length;
  const done = ui.received >= total;
  return html`
    <section class="panel controls" aria-labelledby="controls-heading">
      <h2 id="controls-heading" class="visually-hidden">Feed controls</h2>
      <div class="field">
        <label for="scenario">Synthetic feed</label>
        <select id="scenario" data-change="scenario" data-focus-key="scenario">
          ${scenarios.map(
            (scenario) =>
              html`<option value="${scenario.id}" ${scenario.id === ui.scenario.id ? html`selected` : ''}>
                ${scenario.label}
              </option>`,
          )}
        </select>
        <p class="hint" id="scenario-hint">${ui.scenario.description}</p>
      </div>
      <div class="button-row">
        <button type="button" class="button" data-action="restart" data-focus-key="restart">
          Restart and step through
        </button>
        <button
          type="button"
          class="button"
          data-action="receive-next"
          data-focus-key="receive-next"
          aria-disabled="${done ? 'true' : 'false'}"
        >
          Receive next event
        </button>
        <button
          type="button"
          class="button"
          data-action="receive-all"
          data-focus-key="receive-all"
          aria-disabled="${done ? 'true' : 'false'}"
        >
          Receive all remaining
        </button>
      </div>
    </section>
  `;
}

function renderSummary(ui: UiState): SafeHtml {
  const { log } = ui.review;
  const count = (outcome: Decision['outcome']) => log.filter((entry) => entry.decision.outcome === outcome).length;
  const tiles: Array<[string, string]> = [
    ['Received', `${ui.received} of ${ui.scenario.deliveries.length}`],
    ['Accepted', String(count('accepted'))],
    ['Ignored', String(count('ignored'))],
    ['Quarantined', String(count('quarantined'))],
    ['Awaiting review', String(openItems(ui.review).length)],
  ];
  return html`
    <section aria-labelledby="summary-heading">
      <h2 id="summary-heading" class="visually-hidden">Feed summary</h2>
      <dl class="summary">
        ${tiles.map(([label, value]) => html`<div class="tile"><dt>${label}</dt><dd>${value}</dd></div>`)}
      </dl>
    </section>
  `;
}

function renderQueue(ui: UiState): SafeHtml {
  const open = openItems(ui.review);
  const closed = ui.review.queue.filter((item) => !open.includes(item));
  const entryFor = (item: QueueItem) => ui.review.log.find((entry) => entry.delivery.deliveryId === item.deliveryId);

  const row = (item: QueueItem) => {
    const entry = entryFor(item);
    return html`
      <li>
        <button
          type="button"
          class="row"
          data-action="select"
          data-delivery-id="${item.deliveryId}"
          data-focus-key="queue-${item.deliveryId}"
          aria-current="${ui.selectedDeliveryId === item.deliveryId ? 'true' : 'false'}"
        >
          <span class="row__id">${item.itemId}</span>
          <span class="row__text">${entry ? describeEntry(entry) : ''}</span>
          ${statusChip(ui.review, item)}
        </button>
      </li>
    `;
  };

  let body: SafeHtml;
  if (ui.review.queue.length === 0) {
    body = html`<p class="empty">Nothing needs review. Accepted and quarantined events appear here.</p>`;
  } else {
    body = html`
      ${open.length === 0 ? html`<p class="empty">Every item has been reviewed.</p>` : ''}
      <ul class="rows">
        ${open.map(row)}${closed.map(row)}
      </ul>
    `;
  }

  return html`
    <section class="panel" aria-labelledby="queue-heading">
      <h2 id="queue-heading">Human review queue</h2>
      <p class="hint">Open items first. Select one to inspect the source event and the proposed case update.</p>
      ${body}
    </section>
  `;
}

function renderLog(ui: UiState): SafeHtml {
  const total = ui.scenario.deliveries.length;
  let body: SafeHtml;
  if (ui.review.log.length === 0) {
    body =
      total === 0
        ? html`<p class="empty">This feed has no events. Nothing was received and no case changed.</p>`
        : html`<p class="empty">No events received yet. Use “Receive next event” to start the feed.</p>`;
  } else {
    body = html`
      <ol class="rows">
        ${ui.review.log.map(
          (entry) => html`
            <li>
              <button
                type="button"
                class="row"
                data-action="select"
                data-delivery-id="${entry.delivery.deliveryId}"
                data-focus-key="log-${entry.delivery.deliveryId}"
                aria-current="${ui.selectedDeliveryId === entry.delivery.deliveryId ? 'true' : 'false'}"
              >
                <span class="row__id">
                  <span class="visually-hidden">Delivery </span>#${entry.delivery.deliveryId}
                  <span class="row__time">${formatUtcTime(entry.delivery.receivedAt)}</span>
                </span>
                <span class="row__text">${describeEntry(entry)}</span>
                ${decisionBadge(entry.decision)}
              </button>
            </li>
          `,
        )}
      </ol>
    `;
  }
  return html`
    <section class="panel" aria-labelledby="log-heading">
      <h2 id="log-heading">Event log</h2>
      <p class="hint">Every delivery in arrival order, with what the pipeline decided.</p>
      ${body}
    </section>
  `;
}

function renderChanges(changes: readonly FieldChange[], headers: [string, string]): SafeHtml {
  return html`
    <table class="changes">
      <thead>
        <tr>
          <th scope="col">Field</th>
          <th scope="col">${headers[0]}</th>
          <th scope="col">${headers[1]}</th>
        </tr>
      </thead>
      <tbody>
        ${changes.map(
          (change) => html`
            <tr>
              <th scope="row">${change.label}</th>
              <td>${change.from}</td>
              <td><strong>${change.to}</strong></td>
            </tr>
          `,
        )}
      </tbody>
    </table>
  `;
}

function renderProposal(ui: UiState, item: QueueItem): SafeHtml {
  if (item.kind === 'anomaly') {
    return html`
      <section class="proposal" aria-labelledby="proposal-heading">
        <h3 id="proposal-heading">Quarantined event ${statusChip(ui.review, item)}</h3>
        <p>Quarantined events never produce a case update. They wait here until someone has looked at them.</p>
        ${item.conflictsWithDeliveryId !== null && !item.resolution
          ? html`<p class="hint">
              While this is unreviewed, the proposal from delivery ${item.conflictsWithDeliveryId} cannot be
              approved. Marking it as reviewed releases that hold; it does not approve anything.
            </p>`
          : ''}
        ${item.resolution
          ? html`<p class="resolution">${item.resolution.summary} (${formatUtcTime(item.resolution.at)})</p>`
          : html`
              <div class="button-row">
                <button
                  type="button"
                  class="button button--primary"
                  data-action="acknowledge"
                  data-item-id="${item.itemId}"
                >
                  Mark as reviewed
                </button>
              </div>
            `}
      </section>
    `;
  }

  const current = ui.review.cases.get(item.event.accountId);
  const caseLine = current
    ? html`<p class="case-line">
        Internal case <strong>${current.caseId}</strong> · ${current.accountLabel} · revision ${current.revision}
      </p>`
    : '';

  if (item.resolution) {
    const laterConflicts = idConflicts(ui.review, item.deliveryId);
    return html`
      <section class="proposal" aria-labelledby="proposal-heading">
        <h3 id="proposal-heading">Case update ${statusChip(ui.review, item)}</h3>
        ${caseLine}
        <p class="resolution">${item.resolution.summary} (${formatUtcTime(item.resolution.at)})</p>
        ${item.resolution.appliedChanges.length > 0
          ? renderChanges(item.resolution.appliedChanges, ['Before', 'After'])
          : ''}
        ${laterConflicts.length > 0
          ? html`<p class="hold-note">
              Event ID ${item.event.eventId} was also delivered with different content (delivery
              ${laterConflicts.map((conflict) => conflict.deliveryId).join(', ')}). That delivery was quarantined
              and did not change the outcome recorded here.
            </p>`
          : ''}
      </section>
    `;
  }

  if (!current) return html``;
  const proposal = proposeCaseUpdate(current, item.event);
  const disputes = openIdConflicts(ui.review, item.deliveryId);
  const held = disputes.length > 0;
  return html`
    <section class="proposal" aria-labelledby="proposal-heading">
      <h3 id="proposal-heading">Proposed internal case update ${statusChip(ui.review, item)}</h3>
      ${caseLine}
      ${held
        ? html`
            <div class="hold" id="approval-hold">
              <h4>Approval on hold</h4>
              <p>
                Event ID ${item.event.eventId} was reused with different content, so this proposal cannot be
                approved until the conflicting delivery has been reviewed. It can still be dismissed.
              </p>
              <div class="button-row">
                ${disputes.map(
                  (dispute) => html`
                    <button type="button" class="button" data-action="select" data-delivery-id="${dispute.deliveryId}">
                      Open delivery ${dispute.deliveryId}
                    </button>
                  `,
                )}
              </div>
            </div>
          `
        : ''}
      ${proposal.changes.length > 0
        ? renderChanges(proposal.changes, ['Current', 'Proposed'])
        : html`<p class="resolution">No change needed: the case already matches this update.</p>`}
      ${proposal.cautions.length > 0
        ? html`
            <div class="cautions">
              <h4>Check before approving</h4>
              <ul>
                ${proposal.cautions.map((caution) => html`<li>${caution}</li>`)}
              </ul>
            </div>
          `
        : ''}
      <div class="decide">
        <button
          type="button"
          class="button button--primary"
          data-action="approve"
          data-item-id="${item.itemId}"
          data-focus-key="approve"
          aria-disabled="${held ? 'true' : 'false'}"
          ${held ? html`aria-describedby="approval-hold"` : ''}
        >
          ${proposal.changes.length > 0 ? 'Approve update' : 'Confirm no change'}
        </button>
        <div class="field field--inline">
          <label for="dismiss-reason">Reason for dismissing</label>
          <select
            id="dismiss-reason"
            data-focus-key="dismiss-reason"
            aria-describedby="dismiss-error"
            aria-invalid="${ui.dismissReasonMissing ? 'true' : 'false'}"
          >
            <option value="">Choose a reason</option>
            ${Object.entries(DISMISS_REASONS).map(([value, label]) => html`<option value="${value}">${label}</option>`)}
          </select>
          <button type="button" class="button" data-action="dismiss" data-item-id="${item.itemId}">Dismiss</button>
        </div>
        <p id="dismiss-error" class="field-error">
          ${ui.dismissReasonMissing ? 'Choose a reason before dismissing.' : ''}
        </p>
      </div>
      <p class="hint">
        Approving changes only the case preview on this page. Nothing is sent to another system.
      </p>
    </section>
  `;
}

function renderInspector(ui: UiState): SafeHtml {
  const entry = ui.review.log.find((candidate) => candidate.delivery.deliveryId === ui.selectedDeliveryId);
  if (!entry) {
    return html`
      <section class="panel inspector" aria-labelledby="inspector-heading">
        <h2 id="inspector-heading" tabindex="-1" data-focus-key="inspector-heading">Inspector</h2>
        <p class="empty">Select an item from the review queue or the event log to see why it was handled the way it was.</p>
      </section>
    `;
  }

  const { delivery, event, decision } = entry;
  const item = ui.review.queue.find((candidate) => candidate.deliveryId === delivery.deliveryId);
  const issues = decision.outcome === 'quarantined' ? decision.issues : [];
  const facts: Array<[string, string]> = [
    ['Received', formatUtcTime(delivery.receivedAt)],
    ['Event ID', event?.eventId ?? rawText(delivery.raw, 'eventId') ?? 'Not readable'],
    ['Source', event ? SOURCE_LABEL[event.source] : (rawText(delivery.raw, 'source') ?? 'Not readable')],
    ['Account', event?.accountId ?? rawText(delivery.raw, 'accountId') ?? 'Not readable'],
    ['Source version', event ? String(event.sourceVersion) : 'Not readable'],
  ];

  return html`
    <section class="panel inspector" aria-labelledby="inspector-heading">
      <div class="inspector__head">
        <h2 id="inspector-heading" tabindex="-1" data-focus-key="inspector-heading">
          Delivery ${delivery.deliveryId} ${decisionBadge(decision)}
        </h2>
        <button type="button" class="button button--quiet" data-action="close" data-focus-key="close">
          Close<span class="visually-hidden"> inspector and return to the event log</span>
        </button>
      </div>
      <h3>Why</h3>
      <p>${decision.explanation}</p>
      ${issues.length > 0
        ? html`<ul class="issues">
            ${issues.map((issue) => html`<li>${issue}</li>`)}
          </ul>`
        : ''}
      ${decision.outcome === 'ignored'
        ? html`<p class="resolution">No review needed. No case was changed by this delivery.</p>`
        : ''}
      <dl class="facts">
        ${facts.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`)}
      </dl>
      ${item ? renderProposal(ui, item) : ''}
      <h3 id="source-heading">Source event as received</h3>
      <pre class="source" tabindex="0" aria-labelledby="source-heading">${JSON.stringify(delivery.raw, null, 2)}</pre>
    </section>
  `;
}

function renderCases(ui: UiState): SafeHtml {
  const cases = [...ui.review.cases.values()];
  return html`
    <section class="panel" aria-labelledby="cases-heading">
      <h2 id="cases-heading">Internal cases (preview)</h2>
      <p class="hint">Only approved updates change these. All names and amounts are fictional.</p>
      ${cases.length === 0
        ? html`<p class="empty">No cases are loaded.</p>`
        : html`
            <div class="table-scroll" tabindex="0" role="group" aria-labelledby="cases-heading">
              <table class="cases">
                <thead>
                  <tr>
                    <th scope="col">Case and account</th>
                    <th scope="col">Status</th>
                    <th scope="col" class="numeric">Outstanding</th>
                    <th scope="col" class="numeric"><abbr title="Revision">Rev.</abbr></th>
                  </tr>
                </thead>
                <tbody>
                  ${cases.map(
                    (record) => html`
                      <tr data-case-id="${record.caseId}">
                        <th scope="row">
                          <span class="nowrap">${record.caseId}</span><br />
                          <span class="muted">${record.accountId} · ${record.accountLabel}</span>
                        </th>
                        <td>
                          ${CASE_STATUS_LABEL[record.status]}${record.disputeReference
                            ? html`<br /><span class="muted">${record.disputeReference}</span>`
                            : ''}
                        </td>
                        <td class="numeric">${formatMinor(record.outstandingMinor)}</td>
                        <td class="numeric">${record.revision}</td>
                      </tr>
                    `,
                  )}
                </tbody>
              </table>
            </div>
          `}
    </section>
  `;
}

function renderActivity(ui: UiState): SafeHtml {
  const entries = [...ui.review.audit].reverse();
  return html`
    <section class="panel" aria-labelledby="activity-heading">
      <h2 id="activity-heading">Audit trail</h2>
      <p class="hint">Operator decisions and automatic supersedes, newest first.</p>
      ${entries.length === 0
        ? html`<p class="empty">No review actions yet.</p>`
        : html`
            <ol class="activity">
              ${entries.map(
                (entry) => html`
                  <li>
                    <span class="muted">${formatUtcTime(entry.at)} · ${entry.itemId}</span>
                    ${entry.summary}
                  </li>
                `,
              )}
            </ol>
          `}
    </section>
  `;
}

const SHELL = html`
  <header class="masthead">
    <p class="eyebrow">Work sample · synthetic data</p>
    <h1>Account update review</h1>
    <p class="lede">
      See how each update from the CRM and bank feed was handled, then approve or dismiss the proposed case
      changes.
    </p>
  </header>
  <main>
    <p class="notice">
      Every account, case and event here is invented. This is an independent work sample with no affiliation to,
      or data from, any company. It sends nothing: approvals change only the preview on this page.
    </p>
    <p class="status" role="status" aria-live="polite" data-region="status"></p>
    <div data-region="view"></div>
  </main>
`;

/** Mounts the review dashboard into `root`. All state stays in memory. */
export function mountDashboard(root: HTMLElement, options: DashboardOptions = {}): void {
  const scenarios = options.scenarios ?? SCENARIOS;
  const cases = options.cases ?? SYNTHETIC_CASES;
  const now = options.now ?? (() => new Date().toISOString());

  const initial = scenarios[0];
  if (!initial) {
    root.innerHTML = html`<p class="empty" role="alert">No feed scenarios are configured.</p>`.value;
    return;
  }

  root.innerHTML = SHELL.value;
  const view = root.querySelector<HTMLElement>('[data-region="view"]');
  const status = root.querySelector<HTMLElement>('[data-region="status"]');
  if (!view || !status) throw new Error('Dashboard shell failed to render.');

  let ui = loadScenario(initial, cases, initial.deliveries.length);

  const announce = (message: string) => {
    status.textContent = message;
  };

  /** Re-renders the view and puts keyboard focus back where it belongs. */
  const render = (focusKey?: string) => {
    const active = root.ownerDocument.activeElement;
    const key = focusKey ?? (active instanceof HTMLElement ? active.dataset.focusKey : undefined);

    view.innerHTML = html`
      ${renderControls(ui, scenarios)} ${renderSummary(ui)}
      <div class="layout">
        <div class="column">${renderQueue(ui)} ${renderLog(ui)}</div>
        <div class="column">${renderInspector(ui)} ${renderCases(ui)} ${renderActivity(ui)}</div>
      </div>
    `.value;

    if (!key) return;
    const target = [...view.querySelectorAll<HTMLElement>('[data-focus-key]')].find(
      (element) => element.dataset.focusKey === key,
    );
    target?.focus();
  };

  const receive = (count: number) => {
    const remaining = ui.scenario.deliveries.slice(ui.received, ui.received + count);
    if (remaining.length === 0) {
      announce('No events left in this feed.');
      return;
    }
    const review = remaining.reduce(ingest, ui.review);
    ui = { ...ui, review, received: ui.received + remaining.length };
    const last = review.log.at(-1);
    announce(
      remaining.length === 1 && last
        ? `Delivery ${last.delivery.deliveryId} received. ${decisionLabel(last.decision)}.`
        : `${remaining.length} events received. ${openItems(review).length} awaiting review.`,
    );
    render();
  };

  /** Applies an operator action and reports the outcome either way. */
  const act = (result: ActionResult) => {
    announce(result.message);
    if (!result.ok) return;
    ui = { ...ui, review: result.state, dismissReasonMissing: false };
    render('inspector-heading');
  };

  root.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLElement>('[data-action]');
    if (!button || !root.contains(button)) return;
    const itemId = button.dataset.itemId ?? '';

    switch (button.dataset.action) {
      case 'restart':
        ui = loadScenario(ui.scenario, cases, 0);
        announce(`Feed restarted. ${ui.scenario.deliveries.length} events are waiting to be received.`);
        render();
        break;
      case 'receive-next':
        receive(1);
        break;
      case 'receive-all':
        receive(ui.scenario.deliveries.length);
        break;
      case 'select':
        ui = { ...ui, selectedDeliveryId: Number(button.dataset.deliveryId), dismissReasonMissing: false };
        announce('');
        render('inspector-heading');
        break;
      case 'close': {
        const closed = ui.selectedDeliveryId;
        ui = { ...ui, selectedDeliveryId: null, dismissReasonMissing: false };
        render(`log-${closed}`);
        break;
      }
      case 'approve':
        act(approveProposal(ui.review, itemId, now()));
        break;
      case 'acknowledge':
        act(acknowledgeAnomaly(ui.review, itemId, now()));
        break;
      case 'dismiss': {
        const reason = view.querySelector<HTMLSelectElement>('#dismiss-reason')?.value ?? '';
        if (!isDismissReason(reason)) {
          ui = { ...ui, dismissReasonMissing: true };
          announce('Choose a reason before dismissing.');
          render('dismiss-reason');
          break;
        }
        act(dismissProposal(ui.review, itemId, reason, now()));
        break;
      }
    }
  });

  root.addEventListener('change', (event) => {
    const select = event.target as HTMLSelectElement | null;
    if (select?.dataset.change !== 'scenario') return;
    const scenario = scenarios.find((candidate) => candidate.id === select.value);
    if (!scenario) return;
    ui = loadScenario(scenario, cases, scenario.deliveries.length);
    announce(
      scenario.deliveries.length === 0
        ? `${scenario.label} loaded. This feed has no events.`
        : `${scenario.label} loaded. ${scenario.deliveries.length} events received, ${openItems(ui.review).length} awaiting review.`,
    );
    render();
  });

  render();
  announce(
    `${initial.label} loaded. ${initial.deliveries.length} events received, ${openItems(ui.review).length} awaiting review.`,
  );
}
