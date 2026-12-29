/**
 * `vaubaan__get_mission_catalog` — the mission's catalog as a tool of the door (spec §4.1
 * "Catalog"): the same content `GET /mcp/catalog` answers for the key of the call, so an
 * agent reads it without taking its key out of its configuration. The door answers it
 * before the registry, outside the four conditions: no label, no count, no approval.
 * The content is built by `ExecutionDoor`, shared with the endpoint; this file holds the
 * declaration and the answer's shape only.
 */
import type { CallToolResult, ListToolsResult } from '@modelcontextprotocol/server';
import { z } from 'zod';

export const CATALOG_TOOL_NAME = 'vaubaan__get_mission_catalog';

export const catalogTool: ListToolsResult['tools'][number] = {
  name: CATALOG_TOOL_NAME,
  description:
    "Read this mission's catalog: every tool and whether you may call it, the labels the mission holds with their resources' refs and rights, the rules that place a resource not listed yet, the limits left per label and action, and in `instructions` the whole text the server instructions are cut from. Read it before a long task, and again after a refusal or a change of the mission. Takes no argument; counts against no limit and needs no approval.",
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
};

/** No argument; anything else is refused before the catalog is built. */
const CATALOG_ARGS = z.object({}).strict();

/** Whether the call's arguments are the empty object the tool takes. */
export function catalogArgsValid(args: unknown): boolean {
  return CATALOG_ARGS.safeParse(args).success;
}

/** The catalog as a tool result: JSON text for any client, and the same object structured. */
export function catalogResult(catalog: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(catalog) }],
    structuredContent: catalog,
  };
}

export const CATALOG_ARGS_REFUSED: CallToolResult = {
  isError: true,
  content: [
    {
      type: 'text',
      text: JSON.stringify({
        error: 'invalid-arguments',
        message: `${CATALOG_TOOL_NAME} takes no argument: call it with {}.`,
      }),
    },
  ],
};
