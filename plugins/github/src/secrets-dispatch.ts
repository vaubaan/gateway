/**
 * The repository's Actions secrets and variables, at GitHub (`secrets-call.ts`
 * reads the calls) : the names of its secrets, its variables read, a secret
 * set or deleted, a variable created, updated or deleted.
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis, §7.4.
 *
 * A secret's value leaves this module only sealed : the repository's public
 * key is read first (`GET …/actions/secrets/public-key`), the value sealed
 * with it (`secrets-seal.ts`), and only the sealed box is sent. No answer,
 * refusal or error of this module holds the clear value ; GitHub returns no
 * secret's value, and the listing answers names and dates only.
 */

import { UpstreamProtocolError, isList, isRecord } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import type { OctokitLike } from './octokit-dispatch.ts';
import type { SecretsCall } from './secrets-call.ts';
import { sealForGithub } from './secrets-seal.ts';

type CallOf<T extends SecretsCall['tool']> = Extract<SecretsCall, { tool: T }>;

const HTTP_CREATED = 201;
const HTTP_NOT_FOUND = 404;

const repoOf = (call: SecretsCall) =>
  ({ owner: call.target.owner, repo: call.target.repo }) as const;

export async function dispatchSecrets(octokit: OctokitLike, call: SecretsCall): Promise<unknown> {
  switch (call.tool) {
    case TOOL.listSecrets:
      return listSecrets(octokit, call);
    case TOOL.setSecret:
      return setSecret(octokit, call);
    case TOOL.deleteSecret:
      await octokit.rest.actions.deleteRepoSecret({ ...repoOf(call), secret_name: call.name });
      return { done: 'deleted', secret: call.name };
    case TOOL.listVariables:
      return listVariables(octokit, call);
    case TOOL.getVariable: {
      const { data } = await octokit.rest.actions.getRepoVariable({
        ...repoOf(call),
        name: call.name,
      });
      return isRecord(data) ? variableOf(data) : data;
    }
    case TOOL.setVariable:
      return setVariable(octokit, call);
    case TOOL.deleteVariable:
      await octokit.rest.actions.deleteRepoVariable({ ...repoOf(call), name: call.name });
      return { done: 'deleted', variable: call.name };
  }
}

async function listSecrets(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.listSecrets>,
): Promise<unknown> {
  const { data } = await octokit.rest.actions.listRepoSecrets({
    ...repoOf(call),
    per_page: call.perPage,
    page: call.page,
  });
  const body: unknown = data;
  const secrets = isRecord(body) && isList(body.secrets) ? body.secrets : [];
  return {
    total_count: isRecord(body) ? body.total_count : undefined,
    // Names and dates : GitHub returns no value, and none is asked.
    secrets: secrets
      .filter(isRecord)
      .map((s) => ({ name: s.name, created_at: s.created_at, updated_at: s.updated_at })),
  };
}

/** Reads the repository's public key, seals the value with it, sends only the sealed box. */
async function setSecret(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.setSecret>,
): Promise<unknown> {
  const { data } = await octokit.rest.actions.getRepoPublicKey(repoOf(call));
  const key: unknown = data;
  if (!isRecord(key) || typeof key.key !== 'string' || typeof key.key_id !== 'string') {
    throw new UpstreamProtocolError(
      `${call.tool}: GitHub gave no public key for the repository's secrets; nothing sent.`,
    );
  }
  const sealed = await sealForGithub(call.value, key.key);
  const { status } = await octokit.rest.actions.createOrUpdateRepoSecret({
    ...repoOf(call),
    secret_name: call.name,
    encrypted_value: sealed,
    key_id: key.key_id,
  });
  return {
    done: status === HTTP_CREATED ? 'created' : 'updated',
    secret: call.name,
    next: `Workflows read it as \${{ secrets.${call.name} }}; GitHub never shows its value again.`,
  };
}

async function listVariables(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.listVariables>,
): Promise<unknown> {
  const { data } = await octokit.rest.actions.listRepoVariables({
    ...repoOf(call),
    per_page: call.perPage,
    page: call.page,
  });
  const body: unknown = data;
  const variables = isRecord(body) && isList(body.variables) ? body.variables : [];
  return {
    total_count: isRecord(body) ? body.total_count : undefined,
    variables: variables.filter(isRecord).map(variableOf),
  };
}

function variableOf(v: Record<string, unknown>): Record<string, unknown> {
  return { name: v.name, value: v.value, created_at: v.created_at, updated_at: v.updated_at };
}

/** Updates the variable ; creates it when GitHub has none of that name. */
async function setVariable(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.setVariable>,
): Promise<unknown> {
  const variable = { ...repoOf(call), name: call.name, value: call.value };
  try {
    await octokit.rest.actions.updateRepoVariable(variable);
    return { done: 'updated', variable: call.name };
  } catch (e: unknown) {
    if (!isRecord(e) || e.status !== HTTP_NOT_FOUND) throw e;
  }
  await octokit.rest.actions.createRepoVariable(variable);
  return { done: 'created', variable: call.name };
}
