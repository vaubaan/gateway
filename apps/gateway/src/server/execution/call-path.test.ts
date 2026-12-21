import { MemoryAuditWriter, type CallAuditEntry } from '@vaubaan/gateway-core';
import { brevoPaths, classifyBrevo, TOOL as BREVO } from '@vaubaan/plugin-brevo';
import { githubPaths } from '@vaubaan/plugin-github';
import { classifyGithubOrg, githubOrgPaths, TOOL as GITHUB_ORG } from '@vaubaan/plugin-github-org';
import { PluginRegistry } from '@vaubaan/plugin-sdk';
import { vercelPaths, vercelPlugin } from '@vaubaan/plugin-vercel';
import { parseSlice } from '@vaubaan/policy-engine';
import { describe, expect, it } from 'vitest';

import type { AccountRecord, AccountResourceRecord } from '../store/types';
import { callPath, withCallPath } from './call-path';

const names = new Map([['prj_web', 'web']]);
const nameOf = (ref: string) => names.get(ref) ?? null;
const slices = (...texts: string[]) => texts.map((text) => parseSlice(text));

describe('callPath — the path a call named, level by level', () => {
  it("reads Vercel's project then environment, each in the service's words (SDK 6: no environment has a name of its own on the path)", () => {
    expect(
      callPath(
        vercelPaths,
        slices('vercel.project[prj_web].env[preview].deployment[dpl_1].W'),
        nameOf,
      ),
    ).toEqual([
      { level: 'project', word: 'project', ref: 'prj_web', name: 'web' },
      { level: 'env', word: 'environment', ref: 'preview', name: null },
    ]);
    expect(
      callPath(vercelPaths, slices('vercel.project[prj_web].env[prod].env-var[*].R'), nameOf)[1],
    ).toEqual({ level: 'env', word: 'environment', ref: 'prod', name: null });
  });

  it('stops where the slices part ways, or name no single item', () => {
    expect(
      callPath(
        vercelPaths,
        slices(
          'vercel.project[prj_web].env[preview].deployment[*].R',
          'vercel.project[prj_web].env[prod].deployment[*].R',
        ),
        nameOf,
      ),
    ).toEqual([{ level: 'project', word: 'project', ref: 'prj_web', name: 'web' }]);
    expect(
      callPath(vercelPaths, slices('vercel.project[prj_web].env[*].deployment[*].R'), nameOf),
    ).toHaveLength(1);
    expect(callPath(vercelPaths, slices('vercel.project[prj_*].R'), nameOf)).toEqual([]);
    expect(callPath(vercelPaths, [], nameOf)).toEqual([]);
  });

  it('reads a GitHub branch by its qualified ref, named as discovery names it: repository › branch', () => {
    const branchNames = new Map([['acme/web:feat/x', 'feat/x']]);
    expect(
      callPath(
        githubPaths,
        slices('github.repo[acme/web].branch[feat/x].file[README.md].W'),
        (ref) => branchNames.get(ref) ?? null,
      ),
    ).toEqual([
      { level: 'repo', word: 'repository', ref: 'acme/web', name: null },
      { level: 'branch', word: 'branch', ref: 'feat/x', name: 'feat/x' },
    ]);
  });

  it("passes over a level the call names nothing at: a Brevo list's whole path", () => {
    const classified = classifyBrevo(BREVO.getListContacts, { list_id: 12 }, [
      {
        service: 'brevo',
        ref: '12',
        displayName: 'newsletter-fr',
        level: 'list',
        type: 'list',
        metadata: { kind: 'list' },
      },
    ]);
    if (!('slices' in classified)) throw new Error(classified.denied);
    expect(
      callPath(brevoPaths, classified.slices, (ref) => (ref === '12' ? 'newsletter-fr' : null)),
    ).toEqual([{ level: 'list', word: 'list', ref: '12', name: 'newsletter-fr' }]);
  });

  it("passes over a level the call names nothing at: a GitHub organisation variable's whole path", () => {
    const classified = classifyGithubOrg(GITHUB_ORG.getVariable, { name: 'REGION' }, [], {
      fields: { organization: 'acme' },
    });
    if (!('slices' in classified)) throw new Error(classified.denied);
    expect(
      callPath(githubOrgPaths, classified.slices, (ref) =>
        ref === 'variables:REGION' ? 'REGION' : null,
      ),
    ).toEqual([
      { level: 'actions', word: 'store', ref: 'variables', name: null },
      { level: 'variable', word: 'variable', ref: 'REGION', name: 'REGION' },
    ]);
  });

  it('still stops at a level the slices name differently, one naming it and one not', () => {
    expect(
      callPath(brevoPaths, slices('brevo.domain[acme.com].R', 'brevo.list[12].R'), nameOf),
    ).toEqual([]);
  });

  it('keeps the ref when the item has no known name', () => {
    expect(callPath(vercelPaths, slices('vercel.project[prj_api].R'), nameOf)).toEqual([
      { level: 'project', word: 'project', ref: 'prj_api', name: null },
    ]);
  });
});

describe('withCallPath — the writer that keeps the path', () => {
  const registry = new PluginRegistry([vercelPlugin]);
  const accounts = {
    getById: (id: string) =>
      Promise.resolve(id === 'acc_1' ? ({ id, service: 'vercel' } as AccountRecord) : null),
    listResources: () =>
      Promise.resolve([{ ref: 'prj_web', displayName: 'web' } as AccountResourceRecord]),
  };
  const call = {
    kind: 'call',
    account_id: 'acc_1',
    slices_executed: slices('vercel.project[prj_web].env[preview].deployment[*].R'),
  } as unknown as CallAuditEntry;

  it('writes a classified call with its path, with the name the item has now', async () => {
    const memory = new MemoryAuditWriter();
    await withCallPath(memory, { registry, accounts, onError: () => undefined }).write(call);
    expect(memory.entries[0]).toMatchObject({
      where: [
        { level: 'project', ref: 'prj_web', name: 'web' },
        { level: 'env', ref: 'preview', name: null },
      ],
    });
  });

  it('writes the entry as it is when there is no path, and when reading one fails', async () => {
    const memory = new MemoryAuditWriter();
    const errors: unknown[] = [];
    const writer = withCallPath(memory, {
      registry,
      accounts: { ...accounts, getById: () => Promise.reject(new Error('locked')) },
      onError: (error) => errors.push(error),
    });
    await writer.write(call);
    await writer.write({ ...call, slices_executed: [] });
    expect(memory.entries).toEqual([call, { ...call, slices_executed: [] }]);
    expect(errors).toHaveLength(1);
  });
});
