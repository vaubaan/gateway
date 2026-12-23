/**
 * The host's account import (`POST /api/accounts/import`, spec §4.1 quater), as the gateway
 * names it: the permission it needs and the name of the call it is decided as. No tool of this
 * plugin reaches it; `partsOfAccountImport` (`parts.ts`) gives its one part.
 *
 * Handbook : docs/handbook/services/vaubaan.md.
 */

import { SERVICE_ID } from './identity.ts';

/** The permission an agent's account import needs: the action `account-connect`. */
export const ACCOUNT_CONNECT_RISK = `${SERVICE_ID}.account-connect`;

/**
 * The name of the call the host's import route is decided as (`POST /api/accounts/import`):
 * in the audit, the mission log and the approval request. Not a tool: it carries no `__`,
 * so no door can call it.
 */
export const ACCOUNT_IMPORT_CALL = `${SERVICE_ID}.account-import`;
