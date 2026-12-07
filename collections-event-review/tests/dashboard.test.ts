// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { Scenario } from '../src/fixtures/feeds';
import { mountDashboard } from '../src/ui/dashboard';
import { CASES, balance } from './helpers';

const NOW = '2026-11-18T10:00:00Z';
let root: HTMLElement;

function mount(options: Parameters<typeof mountDashboard>[1] = {}): void {
  mountDashboard(root, { now: () => NOW, ...options });
}

function all(selector: string): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(selector)];
}

function text(selector: string): string {
  return (root.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function button(name: string, within: ParentNode = root): HTMLElement {
  const match = [...within.querySelectorAll<HTMLElement>('button')].find((candidate) =>
    (candidate.textContent ?? '').replace(/\s+/g, ' ').trim().startsWith(name),
  );
  if (!match) throw new Error(`No button starting with "${name}".`);
  return match;
}

function tile(label: string): string {
  const match = all('.tile').find((candidate) => candidate.querySelector('dt')?.textContent === label);
  return match?.querySelector('dd')?.textContent ?? '';
}

function caseRow(caseId: string): string {
  return text(`[data-case-id="${caseId}"]`);
}

function status(): string {
  return text('[role="status"]');
}

/** Opens a delivery from the event log, the way a reviewer would. */
function openDelivery(deliveryId: number): void {
  root.querySelector<HTMLElement>(`[data-focus-key="log-${deliveryId}"]`)?.click();
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  root = document.querySelector<HTMLElement>('#app') as HTMLElement;
});

describe('dashboard', () => {
  it('shows every delivery with its decision and the feed totals', () => {
    mount();

    expect(all('#log-heading ~ ol .badge').map((badge) => badge.textContent)).toEqual([
      'Accepted',
      'Accepted',
      'Ignored: duplicate',
      'Ignored: stale',
      'Accepted',
      'Quarantined: unknown account',
      'Quarantined: event ID conflict',
      'Quarantined: unreadable',
      'Quarantined: unsupported type',
      'Accepted',
      'Accepted',
      'Accepted',
    ]);
    expect(tile('Received')).toBe('12 of 12');
    expect(tile('Accepted')).toBe('6');
    expect(tile('Ignored')).toBe('2');
    expect(tile('Quarantined')).toBe('4');
    expect(tile('Awaiting review')).toBe('8');
    expect(status()).toContain('Mixed morning feed loaded');
    expect(root.textContent).toContain('Every account, case and event here is invented');
  });

  it('explains an ignored delivery and offers no action for it', () => {
    mount();
    openDelivery(4);

    expect(text('.inspector')).toContain('Source version 11 is not newer than version 12');
    expect(text('.inspector')).toContain('No case was changed by this delivery');
    expect(text('.source')).toContain('"eventId": "EVT-BNK-000477"');
    expect(root.querySelector('[data-action="approve"]')).toBeNull();
    expect(document.activeElement?.id).toBe('inspector-heading');
  });

  it('approving a proposal updates the case preview, the queue and the status message', () => {
    mount();
    expect(caseRow('CASE-7F3K2')).toContain('$1,845.00');

    openDelivery(10);
    expect(text('.changes')).toContain('Outstanding balance $1,845.00 $1,200.00');
    button('Approve update').click();

    expect(caseRow('CASE-7F3K2')).toContain('$1,200.00');
    expect(caseRow('CASE-7F3K2')).not.toContain('$1,845.00');
    expect(status()).toContain('Approved for CASE-7F3K2');
    expect(text('#proposal-heading')).toContain('Approved');
    expect(root.querySelector('[data-action="approve"]')).toBeNull();
    expect(tile('Awaiting review')).toBe('7');
    expect(text('.activity')).toContain('Q-010');
    expect(document.activeElement?.id).toBe('inspector-heading');
  });

  it('asks for a reason before dismissing', () => {
    mount();
    openDelivery(11);
    button('Dismiss').click();

    const reason = root.querySelector<HTMLSelectElement>('#dismiss-reason');
    expect(reason?.getAttribute('aria-invalid')).toBe('true');
    expect(text('#dismiss-error')).toBe('Choose a reason before dismissing.');
    expect(status()).toBe('Choose a reason before dismissing.');
    expect(text('#proposal-heading')).toContain('Pending review');

    const select = root.querySelector<HTMLSelectElement>('#dismiss-reason') as HTMLSelectElement;
    select.value = 'source_data_incorrect';
    button('Dismiss').click();

    expect(text('#proposal-heading')).toContain('Dismissed');
    expect(caseRow('CASE-8H4WN')).toContain('$3,100.75');
  });

  it('makes approval visibly unavailable while an event ID is disputed', () => {
    mount();
    openDelivery(5);

    const approve = button('Approve update');
    expect(text('#proposal-heading')).toContain('On hold: ID disputed');
    expect(text('#approval-hold')).toContain('cannot be approved until the conflicting delivery has been reviewed');
    expect(approve.getAttribute('aria-disabled')).toBe('true');
    expect(approve.getAttribute('aria-describedby')).toBe('approval-hold');

    approve.click();
    expect(status()).toContain('Approval is on hold');
    expect(caseRow('CASE-5T1XB')).toContain('$420.00');

    button('Open delivery 7').click();
    button('Mark as reviewed').click();
    expect(status()).toContain('The proposal from delivery 5 is no longer on hold');

    openDelivery(5);
    expect(button('Approve update').getAttribute('aria-disabled')).toBe('false');
    expect(root.querySelector('#approval-hold')).toBeNull();
  });

  it('steps through a feed one delivery at a time', () => {
    mount();
    button('Restart and step through').click();

    expect(tile('Received')).toBe('0 of 12');
    expect(text('#log-heading ~ .empty')).toContain('No events received yet');

    button('Receive next event').click();
    expect(tile('Received')).toBe('1 of 12');
    expect(status()).toBe('Delivery 1 received. Accepted.');

    button('Receive all remaining').click();
    expect(tile('Received')).toBe('12 of 12');
    expect(button('Receive next event').getAttribute('aria-disabled')).toBe('true');

    button('Receive next event').click();
    expect(status()).toBe('No events left in this feed.');
  });

  it('shows empty states for a feed with no events', () => {
    mount();
    const scenario = root.querySelector<HTMLSelectElement>('#scenario') as HTMLSelectElement;
    scenario.value = 'quiet';
    scenario.dispatchEvent(new Event('change', { bubbles: true }));

    expect(text('#log-heading ~ .empty')).toContain('This feed has no events');
    expect(text('#queue-heading ~ .empty')).toContain('Nothing needs review');
    expect(text('.inspector')).toContain('Select an item');
    expect(tile('Received')).toBe('0 of 0');
    expect(status()).toContain('This feed has no events');
  });

  it('renders feed content as text, never as markup', () => {
    const hostile: Scenario = {
      id: 'hostile',
      label: 'Hostile <b>label</b>',
      description: 'Markup in every field.',
      deliveries: [
        {
          deliveryId: 1,
          receivedAt: '2026-11-18T09:00:00Z',
          raw: balance(1, { eventId: '<img src=x onerror="window.pwned=true">', accountId: '<script>alert(1)</script>' }),
        },
      ],
    };
    mount({ scenarios: [hostile], cases: CASES });
    openDelivery(1);

    expect(root.querySelector('img, script, b')).toBeNull();
    expect(text('.inspector')).toContain('<script>alert(1)</script>');
  });
});
