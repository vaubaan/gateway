/**
 * Shared fixtures of the `fly` tests : two apps of the `vaubaan` organization,
 * a credential, pinned images, and the answers an executor reads before the
 * request a test is about.
 */
import type { ExecuteContext, Resource } from '@vaubaan/plugin-sdk';
import type { MockRoute } from '@vaubaan/plugin-sdk/testing';

import { FLY_API_BASE } from '../../src/token.ts';
import {
  API_TOKEN_FIELD,
  APP_TYPE,
  ORG_SLUG_FIELD,
  ORGANIZATION_REF,
  SERVICE_ID,
} from '../../src/identity.ts';
import { executeContextOf } from '@vaubaan/plugin-sdk/testing';
import underTest from '../../src/index.ts';

export const ORG = 'vaubaan';
export const DIGEST = 'a'.repeat(64);
export const IMAGE = `ghcr.io/vaubaan/gateway:1.4.0@sha256:${DIGEST}`;
export const OLD_IMAGE = `ghcr.io/vaubaan/gateway:1.3.0@sha256:${'b'.repeat(64)}`;
export const TOKEN = 'FlyV1 fm2_abcdefghijklmnopqrstuvwxyz0123456789';

export function app(name: string, id: string): Resource {
  return {
    service: SERVICE_ID,
    ref: name,
    displayName: name,
    type: APP_TYPE,
    parent: ORGANIZATION_REF,
    metadata: {
      app_id: id,
      org_slug: ORG,
      network: `${name}-net`,
    },
  };
}

/** A production app. */
export const acme = app('acme-gw', 'app-acme');
/** A canary instance. */
export const canary = app('canary-gw', 'app-canary');

export const credential = (fields: Record<string, string> = {}) => ({
  kind: 'api-key' as const,
  fields: {
    [API_TOKEN_FIELD]: TOKEN,
    [ORG_SLUG_FIELD]: ORG,
    ...fields,
  },
  metadata: {},
});

/** An execute context ; `settings` are the account's settings at this call. */
export function context(
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = [acme],
  settings: Record<string, string> = {},
): ExecuteContext {
  return executeContextOf(underTest, {
    credential: credential(),
    settings,
    fetch,
    resources,
  });
}

export const config = (image: string = IMAGE, mounts: unknown[] = []) => ({
  image,
  guest: { cpu_kind: 'shared', cpus: 1, memory_mb: 512 },
  mounts,
});

/** `GET /apps/<name>` answering the identity discovery recorded. */
export function appIdentityRoute(resources: readonly Resource[] = [acme, canary]): MockRoute {
  return {
    method: 'GET',
    url: (url) => /\/v1\/apps\/[^/?]+$/.test(url),
    respond: (call) => {
      const name = decodeURIComponent(call.url.split('/').pop() ?? '');
      const found = resources.find((r) => r.ref === name);
      return { id: found?.metadata?.app_id ?? 'unknown', name, organization: { slug: ORG } };
    },
  };
}

/** `GET /apps/<a>/machines/<m>` answering a machine with `machineConfig`. */
export function machineRoute(machineConfig: unknown = config(OLD_IMAGE)): MockRoute {
  return {
    method: 'GET',
    url: (url) => /\/machines\/[^/?]+$/.test(url),
    body: { id: 'm1', config: machineConfig, version: 'v1' },
  };
}

export const leaseRoutes: readonly MockRoute[] = [
  {
    method: 'POST',
    url: (url) => url.endsWith('/lease'),
    body: {
      // Fly's answer, as fly-go's MachineLease decodes it.
      status: 'success',
      data: { nonce: 'n-1', expires_at: 1796313600, owner: 'ops@acme.test', version: 'v1' },
    },
  },
  { method: 'DELETE', url: (url) => url.endsWith('/lease'), body: {} },
];

export const API = FLY_API_BASE;
