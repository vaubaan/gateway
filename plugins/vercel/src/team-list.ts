/**
 * `list_teams`, cut to the account's team (P715 §2.6, SDK 5.0 resource tree).
 *
 * Handbook : docs/handbook/services/vercel.md (teams).
 *
 * Vercel's MCP server answers every team the token's user belongs to, whatever `teamId` the
 * forward carries. An account is one team (the credential's `team_id`), so the answer keeps
 * that team alone: a team object is kept when its `id` is the account's. The payload may be
 * `{ teams, pagination }` or a bare list. Any other shape, or a text part that is not JSON, is
 * replaced by a note: the filter fails closed, and never shows a team it could not read.
 */
import { isList, isRecord, type McpToolResult } from '@vaubaan/plugin-sdk';

/** What replaces an answer the filter cannot read. */
export const TEAM_LIST_UNREADABLE =
  'The team list could not be read; it is withheld so that no team but this account’s is shown.';

function isTeam(value: unknown, teamId: string): boolean {
  return isRecord(value) && value.id === teamId;
}

/** The payload with the account's team only, or `null` when its shape is not a team list. */
export function teamPayloadOf(payload: unknown, teamId: string): unknown {
  if (isList(payload)) return payload.filter((t) => isTeam(t, teamId));
  if (!isRecord(payload) || !isList(payload.teams)) return null;
  const teams = payload.teams.filter((t) => isTeam(t, teamId));
  const out: Record<string, unknown> = { teams };
  // Paging that counted every team would tell how many others there are.
  if (isRecord(payload.pagination)) out.pagination = { count: teams.length };
  return out;
}

/** The tool result with the account's team alone, every text part and the structured content. */
export function teamListResult(result: McpToolResult, teamId: string): McpToolResult {
  if (result.isError) return result;
  const content = result.content.map((part) => {
    if (part.type !== 'text') return part;
    let parsed: unknown;
    try {
      parsed = JSON.parse(part.text);
    } catch {
      return { type: 'text' as const, text: TEAM_LIST_UNREADABLE };
    }
    const kept = teamPayloadOf(parsed, teamId);
    return {
      type: 'text' as const,
      text: kept === null ? TEAM_LIST_UNREADABLE : JSON.stringify(kept, null, 2),
    };
  });
  const { structuredContent, ...rest } = result;
  const structured =
    structuredContent === undefined ? undefined : teamPayloadOf(structuredContent, teamId);
  return { ...rest, content, ...(isRecord(structured) ? { structuredContent: structured } : {}) };
}
