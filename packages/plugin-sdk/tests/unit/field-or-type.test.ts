/**
 * The kit's hint on a rule field that should be a type (risk model §2.3): one resource, one
 * value of each of its fields.
 */
import { describe, expect, it } from 'vitest';

import type { PluginDemo, ServicePlugin } from '../../src/index.ts';
import { fieldTypeHints } from '../../src/testing/index.ts';

const plugin = {
  id: 'host',
  examples: { host__deploy: [{ args: { project: 'shop', env: 'preview' } }] },
  parts(_tool: string, args: Record<string, unknown>) {
    return {
      parts: [
        {
          type: 'project',
          resource: String(args.project),
          action: 'host.deploy',
          fields: { environment: String(args.env) },
        },
      ],
    };
  },
} as unknown as ServicePlugin;

const demo = (env: string): PluginDemo =>
  ({
    resources: [{ type: 'project', ref: 'shop', name: 'shop' }],
    useCases: [
      {
        id: 'ship',
        title: 'Ship',
        calls: [{ tool: 'host__deploy', args: { project: 'shop', env } }],
      },
    ],
  }) as unknown as PluginDemo;

describe('a rule field that should be a type', () => {
  it('names a field one resource shows two values of', () => {
    expect(fieldTypeHints(plugin, demo('production'))).toEqual([
      "project 'shop' shows environment = preview, production: 'environment' names something under the project, declare it a child type",
    ]);
  });

  it('says nothing when each resource keeps one value', () => {
    expect(fieldTypeHints(plugin, demo('preview'))).toEqual([]);
  });
});
