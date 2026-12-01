/**
 * `vaubaan__how_to_connect_account` — a tool the gateway answers itself (spec §4.1 bis,
 * §4.1 quater; ADR agent-connects-an-account-by-its-key). It tells an agent how to connect
 * an account of a service that takes a key: from its shell, with `curl` reading the key
 * from the `.env`, to `POST /api/accounts/import`, with the same mission key as `/mcp`.
 *
 * It receives no secret and connects nothing: its arguments are `{ service }` alone,
 * strict; anything else is refused without being echoed, and the door audits only the
 * arguments' fingerprint. Shown only to a mission holding its creator's Vaubaan account,
 * the one the route accepts.
 */
import type { CallToolResult, ListToolsResult } from '@modelcontextprotocol/server';
import type { MissionContext } from '@vaubaan/gateway-core';
import type { CredentialField, PluginRegistry } from '@vaubaan/plugin-sdk';
import { ACCOUNT_CONNECT_RISK } from '@vaubaan/plugin-vaubaan';
import { z } from 'zod';

import { MISSION_TOKEN_ENV } from '../missions';
import type { HostTool } from './door';

/** Where the import route is served (`src/app/api/accounts/import/route.ts`). */
export const ACCOUNT_IMPORT_PATH = '/api/accounts/import';

export const CONNECT_GUIDE_TOOL_NAME = 'vaubaan__how_to_connect_account';

/** The service whose account a mission must hold to see the tool and use the route. */
const VAUBAAN_SERVICE = 'vaubaan';

/** Its first words are the rule: a tool never carries a secret. */
export const connectGuideTool: ListToolsResult['tools'][number] = {
  name: CONNECT_GUIDE_TOOL_NAME,
  description: [
    'NEVER pass a secret (API key, token, password) to this tool or to any MCP tool: a secret is pushed only with `curl` from your shell, reading it from the `.env`, so it never enters your context.',
    'Takes only `service` (a service id, e.g. `github`) and answers how to connect an account of it by its key: the HTTPS route, the fields it expects, and the `curl` command, authenticated with the same mission key as `/mcp` (`Authorization: Bearer $' +
      MISSION_TOKEN_ENV +
      '`).',
    'This tool receives no secret and connects nothing itself. The account is connected in the name of the mission’s creator, under the permission `' +
      ACCOUNT_CONNECT_RISK +
      '` (macro-action "Connect accounts"): the route answers `risk-not-accepted` when the mission lacks it, and `approval-required` with a URL when the creator must approve first; run the same command again once they did.',
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: {
      service: {
        type: 'string',
        minLength: 1,
        maxLength: 100,
        description: 'Service id, e.g. `github`. Never a secret.',
      },
    },
    required: ['service'],
    additionalProperties: false,
  },
};

const schema = z.object({ service: z.string().min(1).max(100) }).strict();

const result = (body: object, isError = false): CallToolResult => ({
  ...(isError ? { isError: true } : {}),
  content: [{ type: 'text', text: JSON.stringify(body) }],
});

/** The mission holds its creator's Vaubaan account, not lost. */
export function holdsVaubaanAccount(ctx: MissionContext): boolean {
  return ctx.accounts.some(
    (account) => account.service === VAUBAAN_SERVICE && account.lost === undefined,
  );
}

/** The variable of the `.env` the command reads a field from, as a suggestion. */
function envNameOf(service: string, field: string): string {
  return `${service}_${field}`.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
}

/** A `jq --arg` name: the field's own when it is an identifier. */
function argNameOf(field: string, index: number): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(field) ? field : `field_${index}`;
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The command: the `.env` loaded in the shell, the body built by `jq`, piped to `curl`. */
export function connectCommand(
  url: string,
  service: string,
  fields: readonly CredentialField[],
  alternative: string | null,
): string {
  const args = fields.map((field, i) => ({ field, arg: argNameOf(field.name, i) }));
  const jqArgs = args.map(({ field, arg }) => `--arg ${arg} "$${envNameOf(service, field.name)}"`);
  const jqFields = args.map(({ field, arg }) => `${JSON.stringify(field.name)}: $${arg}`);
  const filter = `{service: ${JSON.stringify(service)}${
    alternative ? `, alternative: ${JSON.stringify(alternative)}` : ''
  }, fields: {${jqFields.join(', ')}}}`;
  return [
    'set -a; . ./.env; set +a',
    `jq -n ${[...jqArgs, shellSingleQuote(filter)].join(' ')} \\`,
    `  | curl -sS -X POST ${shellSingleQuote(url)} \\`,
    `      -H "Authorization: Bearer $${MISSION_TOKEN_ENV}" \\`,
    `      -H 'Content-Type: application/json' \\`,
    '      --data-binary @-',
  ].join('\n');
}

export function createConnectGuideTool(deps: {
  readonly registry: Pick<PluginRegistry, 'get'>;
  readonly publicUrl: URL;
}): HostTool {
  const url = new URL(ACCOUNT_IMPORT_PATH, deps.publicUrl).href;
  return {
    declaration: connectGuideTool,
    listedFor: holdsVaubaanAccount,
    run: async (ctx, raw) => {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        // Never echoed: an unexpected argument may be the very secret this tool must not carry.
        return result(
          {
            error: 'invalid-arguments',
            message:
              'This tool takes only `service`. Nothing was read, stored or echoed. Never pass a secret to an MCP tool: push it with `curl` from your shell, as this tool answers for `{ "service": "<id>" }`.',
          },
          true,
        );
      }
      const holder = ctx.token.holder;
      if (holder.kind === 'member' && holder.user_id !== ctx.mission.creator_id) {
        return result(
          {
            error: 'teammate-key-not-allowed',
            message:
              'This key belongs to a teammate of the mission, not to its creator: it cannot connect an account in their name.',
          },
          true,
        );
      }
      if (!holdsVaubaanAccount(ctx)) {
        return result(
          {
            error: 'vaubaan-account-required',
            message:
              'This mission does not hold its creator’s Vaubaan account: its key cannot connect an account.',
          },
          true,
        );
      }
      const { service } = parsed.data;
      const registered = deps.registry.get(service);
      if (!registered) {
        return result(
          {
            error: 'service-unknown',
            message: `This instance runs no service '${service}'.`,
            hint: 'Use a service id of `vaubaan__list_my_accounts` or `vaubaan__get_catalog`; a service the instance does not run yet is connected first in the interface.',
          },
          true,
        );
      }
      const { plugin } = registered;
      const credential = plugin.credential;
      if (credential.kind !== 'api-key') {
        return result(
          {
            error: 'not-connected-by-key',
            message: `${plugin.displayName} does not connect by a key: its owner connects it in the interface (Accounts → Connect a service).`,
          },
          true,
        );
      }
      const alternatives = credential.alternatives ?? [];
      const first = alternatives[0] ?? null;
      const inFirst = (field: CredentialField) =>
        !alternatives.some((alt) => alt.fields.includes(field.name)) ||
        (first?.fields.includes(field.name) ?? false);
      return result({
        rule: 'Never pass a secret to an MCP tool. Run the command below in your shell: it reads the key from the `.env`, so the key never enters your context.',
        service,
        service_label: plugin.displayName,
        key: credential.label,
        route: { method: 'POST', url },
        authorization: `Bearer $${MISSION_TOKEN_ENV} (the same mission key as /mcp)`,
        body: '{ "service": string, "fields": { <name>: <value> }, "name"?: string, "alternative"?: string }',
        fields: credential.fields.map((field) => ({
          name: field.name,
          label: field.label,
          secret: field.secret,
          required: field.required ?? true,
          env: envNameOf(service, field.name),
          ...(field.help ? { help: field.help } : {}),
        })),
        ...(alternatives.length > 0
          ? {
              alternatives: alternatives.map((alt) => ({
                id: alt.id,
                label: alt.label,
                fields: alt.fields,
              })),
            }
          : {}),
        curl: connectCommand(url, service, credential.fields.filter(inFirst), first?.id ?? null),
        permission: ACCOUNT_CONNECT_RISK,
        next: 'Rename the variables to those of your `.env`. The answer names the account connected in the mission creator’s name; a key the service refuses stores nothing. If it answers `approval-required`, give its URL to the creator and run the same command once they approved; `risk-not-accepted` means the mission lacks "Connect accounts": the creator adds it to the mission.',
      });
    },
  };
}
