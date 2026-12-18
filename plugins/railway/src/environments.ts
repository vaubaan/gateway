/**
 * A Railway account's resources are the environments of its projects (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, settled 2026-12-13): a project
 * with production and staging is two resources, so an owner's rules put production in its own
 * label. Each one's ref is its project's id, `:` and its own id (`qualifiedRef`, the level
 * `environment` qualified by `project`); its name is `project/environment`; its metadata
 * carries what the classifier binds ids to: the project, every environment and service of it.
 *
 * The classifier and `execute` read projects (`resolveTarget`): `projectsOf` gives them back
 * from the environments the gateway passes, one per project, its environments and services
 * as discovery listed them. A resource without a project in its metadata (the SDK 6 root and
 * project resources) is not read: nothing is kept for it.
 *
 * SDK 6 (plugin 8.0.0): discovery lists the account, the root, then each project under it and
 * the project's environments under the project (`projectResources`); an environment carries its
 * Railway name in the rule field `environment`.
 */
import { isRecord, qualifiedRef, type Resource } from '@vaubaan/plugin-sdk';

import { environmentsOf, servicesOf } from './classify.ts';
import {
  ACCOUNT_REF,
  ACCOUNT_TYPE,
  ENVIRONMENT_TYPE,
  PROJECT_TYPE,
  SERVICE_ID,
} from './identity.ts';

export interface RailwayNamed {
  readonly id: string;
  readonly name: string;
}

/** A project as discovery or a creating call reads it. */
export interface RailwayProjectFacts {
  readonly id: string;
  readonly name: string;
  readonly environments: readonly RailwayNamed[];
  readonly services: readonly RailwayNamed[];
}

/** The rule field an owner sorts environments by: its name at Railway. */
export const ENVIRONMENT_FIELD = 'environment';

/** One resource per environment of the project, in the order Railway lists them. */
export function environmentResources(project: RailwayProjectFacts): Resource[] {
  return project.environments.map((env) => ({
    service: SERVICE_ID,
    ref: qualifiedRef(project.id, env.id),
    displayName: `${project.name}/${env.name}`,
    level: 'environment',
    type: ENVIRONMENT_TYPE,
    parent: project.id,
    fields: { [ENVIRONMENT_FIELD]: env.name },
    metadata: {
      project: { id: project.id, name: project.name },
      [ENVIRONMENT_FIELD]: env.name,
      environments: project.environments.map(({ id, name }) => ({ id, name })),
      services: project.services.map(({ id, name }) => ({ id, name })),
    },
  }));
}

/**
 * The projects of the environments passed, one per project in first-seen order, as the
 * classifier reads them: the project's id as ref, its name, its environments and services.
 */
/** The account, the root of the SDK 6 tree, listed first by discovery. */
export const ACCOUNT_RESOURCE: Resource = {
  service: SERVICE_ID,
  ref: ACCOUNT_REF,
  displayName: 'Railway account',
  type: ACCOUNT_TYPE,
};

/**
 * A project and its environments, as discovery lists them in SDK 6: the project under the
 * root, then each environment under the project (`environmentResources`).
 */
export function projectResources(project: RailwayProjectFacts): Resource[] {
  return [
    {
      service: SERVICE_ID,
      ref: project.id,
      displayName: project.name,
      type: PROJECT_TYPE,
      parent: ACCOUNT_REF,
    },
    ...environmentResources(project),
  ];
}

export function projectsOf(resources: readonly Resource[]): Resource[] {
  const out = new Map<string, Resource>();
  for (const r of resources) {
    if (r.service !== SERVICE_ID) continue;
    const project = r.metadata?.project;
    if (!isRecord(project) || typeof project.id !== 'string' || typeof project.name !== 'string')
      continue;
    if (out.has(project.id)) continue;
    // Services not recorded stay unknown (no key), so the refusal asks for a refresh.
    const services = servicesOf(r);
    out.set(project.id, {
      service: SERVICE_ID,
      ref: project.id,
      displayName: project.name,
      metadata: {
        environments: [...environmentsOf(r)],
        ...(services === null ? {} : { services: [...services] }),
      },
    });
  }
  return [...out.values()];
}
