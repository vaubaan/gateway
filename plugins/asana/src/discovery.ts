/**
 * Resource discovery of the `asana` service : the account (the token's user, the SDK 6
 * root), each workspace it belongs to under it, and one resource per project it can see
 * under its workspace.
 *
 * Handbook : docs/handbook/services/asana.md.
 *
 * `GET /users/me` gives the workspaces, then
 * `GET /workspaces/{gid}/projects?archived=false` is read page by page
 * (`next_page.offset`, 100 a page) up to `MAX_PROJECTS` across all
 * workspaces. Every answer goes through a guard, every gid through
 * `asanaGid` ; an answer it does not recognise is Asana's failure
 * (`UpstreamProtocolError`), more projects than the ceiling fail the
 * discovery (a plain `Error`).
 */

import {
  UpstreamProtocolError,
  isList,
  isRecord,
  type AccountContext,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { getObject, isDataList, nextOffsetOf, request, type Json } from './api.ts';
import { asanaGid, offsetToken } from './ids.ts';
import { ACCOUNT_TYPE, PROJECT_TYPE, SERVICE_ID, WORKSPACE_TYPE } from './identity.ts';

/** Most projects one account exposes, all workspaces together. */
export const MAX_PROJECTS = 500;

function unexpected(message: string): never {
  throw new UpstreamProtocolError(`Asana discovery: ${message}`);
}

export interface Workspace {
  readonly gid: string;
  readonly name: string;
}

/** The workspaces of a `GET /users/me` answer, each gid through the grammar. */
export function workspacesOf(me: Json): Workspace[] {
  if (!isList(me.workspaces)) return unexpected('unexpected workspaces in /users/me');
  return me.workspaces.map((w) => {
    const gid = isRecord(w) ? asanaGid(w.gid) : null;
    if (!gid || !isRecord(w)) return unexpected('unexpected workspace in /users/me');
    return { gid, name: typeof w.name === 'string' ? w.name : gid };
  });
}

function projectResource(project: unknown, workspace: Workspace): Resource | null {
  if (!isRecord(project)) return unexpected('unexpected project in the answer');
  const gid = asanaGid(project.gid);
  if (!gid) return unexpected('unexpected project gid in the answer');
  if (project.archived === true) return null;
  const name = typeof project.name === 'string' && project.name !== '' ? project.name : gid;
  const team =
    isRecord(project.team) && typeof project.team.name === 'string' ? project.team.name : null;
  return {
    service: SERVICE_ID,
    ref: gid,
    type: PROJECT_TYPE,
    parent: workspace.gid,
    ...(team ? { fields: { team } } : {}),
    displayName: `${team ?? workspace.name} / ${name}`,
    metadata: {
      workspace_gid: workspace.gid,
      workspace_name: workspace.name,
      ...(team ? { team_name: team } : {}),
    },
  };
}

/** The root (SDK 6): the Asana user the token belongs to, named as Asana names them. */
export function accountResource(me: Json): Resource {
  const gid = asanaGid(me.gid) ?? unexpected('unexpected user gid in /users/me');
  const name =
    typeof me.name === 'string' && me.name !== ''
      ? me.name
      : typeof me.email === 'string' && me.email !== ''
        ? me.email
        : gid;
  return { service: SERVICE_ID, ref: gid, type: ACCOUNT_TYPE, displayName: name };
}

export async function discoverAsanaResources(ctx: AccountContext): Promise<readonly Resource[]> {
  const me = await getObject(ctx, '/users/me', ['name', 'email', 'workspaces.name']);
  const account = accountResource(me);
  const listed: Resource[] = [account];
  const found: Resource[] = [];
  for (const workspace of workspacesOf(me)) {
    listed.push({
      service: SERVICE_ID,
      ref: workspace.gid,
      type: WORKSPACE_TYPE,
      parent: account.ref,
      displayName: workspace.name,
    });
    let offset: string | null = null;
    do {
      const query = new URLSearchParams({
        archived: 'false',
        limit: '100',
        opt_fields: 'name,archived,workspace.name,team.name',
      });
      if (offset) query.set('offset', offset);
      const page = await request(ctx, 'GET', `/workspaces/${workspace.gid}/projects`, isDataList, {
        query,
      });
      for (const project of page.data) {
        const resource = projectResource(project, workspace);
        if (resource) found.push(resource);
      }
      if (found.length > MAX_PROJECTS) {
        throw new Error(
          `${SERVICE_ID}: this account sees more than ${MAX_PROJECTS} projects; connect an account that sees fewer`,
        );
      }
      const next = nextOffsetOf(page);
      offset =
        next === null ? null : (offsetToken(next) ?? unexpected('unexpected next_page offset'));
    } while (offset);
  }
  return [...listed, ...found];
}
