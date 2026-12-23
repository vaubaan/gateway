/**
 * Classifier of the `caldav` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7 ; docs/spec/vaubaan-gateway.md §10
 *            ("a classification error is a security hole").
 * Handbook : docs/handbook/services/caldav.md.
 *
 * Pure : no IO, no credential, no clock. Every slice is rooted at the
 * calendar the call names, one of the mission's resources. Rules :
 *
 *   1. One calendar per call : `calendar` names one of the mission's calendars,
 *      or is omitted when the mission holds exactly one. Anything else is
 *      denied — never the single calendar as a silent substitute.
 *   2. A read over more than 31 days adds `wide-range.R` ; over more than
 *      366 days, or with a bound that does not parse, it is denied.
 *   3. A write is `event.W` (create), `event[id].W` (change) or
 *      `event[id].delete.W` (delete), plus `attendee-zone[<z>].W` when the
 *      people the call names — the `attendees` argument — are not only the
 *      account itself. The zone is the worst of them : `internal` <
 *      `allowlist` < `external`. An attendee that does not parse as one
 *      address refuses the call.
 *   4. For a change or a deletion, who the server will notify is stated in
 *      `attendees` and priced here ; `execute` reads the event first and
 *      declines when it concerns somebody in a worse zone than the one
 *      priced (handbook). The classifier cannot read the
 *      server, so the statement is what it classifies — and what the
 *      executor holds the call to.
 *   5. Identifiers are checked by the grammars `execute` uses (`calendarRef`,
 *      `eventId`, `etagValue`) ; a value outside them is refused, never
 *      escaped (ADR plugin-identifiers-one-grammar-for-classify-and-execute).
 *      An argument the tool does not declare refuses the call.
 */

import {
  identSegment,
  type ClassifyOutcome,
  type Resource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { type AttendeeZone, type CaldavCall, readCaldavCall } from './call.ts';
import { CALDAV_PLUGIN_ID } from './identity.ts';

/** Keys of `Resource.metadata` the classifier reads ; the three lists are the owner's to edit. */
export const CALDAV_METADATA_KEYS = [
  'internal_domains',
  'allowlist_domains',
  'allowlist_addresses',
  'account_addresses',
] as const;

// ─── Slices ────────────────────────────────────────────────────────────────

const name = (value: string): SliceSegment => ({ kind: 'name', value });

function slice(action: 'R' | 'W', calendar: string, rest: readonly SliceSegment[]): Slice {
  return {
    service: CALDAV_PLUGIN_ID,
    path: [name('calendar'), identSegment(calendar), ...rest],
    action,
  };
}

const zoneSlice = (calendar: string, zone: AttendeeZone): Slice | null =>
  zone === 'none'
    ? null
    : slice('W', calendar, [name('attendee-zone'), { kind: 'ident', value: zone }]);

/** The slices of a call `readCaldavCall` accepted (SDK 5). */
function slicesOf(call: CaldavCall): Slice[] {
  switch (call.kind) {
    case 'list-calendars':
      return call.calendars.map((ref) => slice('R', ref, []));
    case 'read-events': {
      const slices = [slice('R', call.calendar, [name('event'), { kind: 'ident', value: '*' }])];
      if (call.wide) slices.push(slice('R', call.calendar, [name('wide-range')]));
      return slices;
    }
    case 'read-event':
      return [slice('R', call.calendar, [name('event'), identSegment(call.event)])];
    case 'create': {
      const zone = zoneSlice(call.calendar, call.zone);
      const slices = [slice('W', call.calendar, [name('event')])];
      return zone ? [...slices, zone] : slices;
    }
    case 'change':
    case 'delete': {
      const target = [name('event'), identSegment(call.event)];
      const containment =
        call.kind === 'delete'
          ? slice('W', call.calendar, [...target, name('delete')])
          : slice('W', call.calendar, target);
      const zone = zoneSlice(call.calendar, call.zone);
      return zone ? [containment, zone] : [containment];
    }
  }
}

export function classifyCaldav(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const read = readCaldavCall(tool, args, resources);
  if ('denied' in read) return { denied: read.denied };
  return { slices: slicesOf(read.call) };
}
