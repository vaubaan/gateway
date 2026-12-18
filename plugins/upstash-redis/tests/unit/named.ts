/**
 * A call names its database (SDK 6: an absent `databaseId` is never deduced, even when one
 * database alone is given). The tests of commands, risks and requests are about the call, not
 * about which database it names: `named` gives a call that names none the first database given.
 */
import type { Resource } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, SERVICE_ID } from '../../src/identity.ts';
import { ACCOUNT_TOOL_NAMES } from '../../src/tools.ts';

export function named(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[],
): Record<string, unknown> {
  if (ACCOUNT_TOOL_NAMES.has(tool) || 'databaseId' in args || 'database_id' in args) return args;
  const first = resources.find((r) => r.service === SERVICE_ID && r.type !== ACCOUNT_TYPE);
  return first === undefined ? args : { databaseId: first.ref, ...args };
}
