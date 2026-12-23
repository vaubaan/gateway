/**
 * Classifier of the `cloudflare-dns` service : `(tool, args, resources) → slices`.
 *
 * Spec : docs/spec/gateway-risk-model.md §3, §7 ; docs/spec/vaubaan-gateway.md
 *        §10 ("a classification error is a security hole").
 *
 * Pure : no IO, no credential, no `Date`. Every zone-scoped slice is rooted
 * at `cloudflare-dns.account[<account id>].zone[<zone id>]` where the zone is
 * the mission resource the call targets (`zone_id` argument, its id or its
 * name, resolved by `resolveZoneResource` like `execute` does ; or the single
 * zone of the mission) and the account id comes from that resource's
 * metadata (`*` when unknown).
 *
 * Conventions :
 *
 *   1. **Layered record writes.** Every record write emits `record[R].W`
 *      (risk `record-write`), or for a deletion `record[R].delete.W` (risk
 *      `record-delete`), which the recursive `record[**].W` pattern
 *      co-matches. A create, update **or deletion** of an apex, wildcard, MX
 *      or NS record also emits `record[R].critical.W` (risk
 *      `critical-record-write`). A mission therefore needs `record-write`
 *      for any record change, and the specific risks on top for the
 *      sensitive ones.
 *   2. **Sensitivity from the arguments, conservatively.** `type` and `name`
 *      decide ; when either is missing the write is critical — a
 *      `delete_record` that only carries `record_id` is a critical write.
 *      `execute` verifies the declared sensitivity against the record's
 *      current state before an update or a deletion.
 *   3. **`list_zones` is account-wide.** It emits `zone[*].R` on the account
 *      shared by the mission's zones (or `account[*]`) ; `execute` answers
 *      the mission's zones from the gateway's resources, without a request.
 *   4. Identifiers that reach the request path (`zone_id`, `record_id`) must
 *      pass `pathIdent` — one path segment, no dot, no separator — the same
 *      function `execute` applies ; a malformed one is `denied`, never
 *      escaped.
 */

import { type ClassifyOutcome, type Resource } from '@vaubaan/plugin-sdk';

import { readCloudflareDnsCall } from './call.ts';

/** `ServicePlugin.classify`: the slices of the call, or its refusal, the reason alone. */
export function classifyCloudflareDns(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const read = readCloudflareDnsCall(tool, args, resources);
  return 'denied' in read ? { denied: read.denied } : read;
}
