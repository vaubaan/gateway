/**
 * The host answers its own tools by exact name before the registry (ADR
 * platform-management-is-a-plugin-on-the-execution-door): a plugin tool named
 * like one of them would never run, so the boot refuses it, naming the plugin.
 */
import { PluginRegistry, PluginRegistryError } from '@vaubaan/plugin-sdk';
import { vaubaanPlugin } from '@vaubaan/plugin-vaubaan';
import { describe, expect, it } from 'vitest';

import { catalogTool } from '../execution/catalog-tool';
import { connectGuideTool } from '../execution/connect-guide';
import { REQUEST_TOOL_NAME } from '../execution/request-tool';
import { checkHostToolNames, HOST_TOOL_NAMES, hostToolNameProblems } from './registry';
import { SHIPPED_PLUGINS } from './shipped-plugins';
import { REPOSITORY_PLUGINS } from '../../../tests/support/plugins/repository';

describe('host tool names', () => {
  it('the host answers `vaubaan__how_to_connect_account`, `vaubaan__request` and `vaubaan__get_mission_catalog`: agents call them by name, so a rename breaks them', () => {
    expect(HOST_TOOL_NAMES).toEqual([
      'vaubaan__how_to_connect_account',
      'vaubaan__request',
      'vaubaan__get_mission_catalog',
    ]);
    expect(HOST_TOOL_NAMES).toContain(catalogTool.name);
    expect(HOST_TOOL_NAMES).toContain(connectGuideTool.name);
    expect(HOST_TOOL_NAMES).toContain(REQUEST_TOOL_NAME);
  });

  it('no shipped plugin takes a host tool name, the `vaubaan` plugin included', () => {
    expect(hostToolNameProblems(REPOSITORY_PLUGINS)).toEqual([]);
    // The server compiles the `vaubaan` plugin, whatever the catalog installs beside it.
    expect(SHIPPED_PLUGINS).toContain(vaubaanPlugin);
  });

  it('a plugin tool named like a host tool stops the boot, naming the plugin and the tool', () => {
    const base = vaubaanPlugin;
    const intruder = {
      ...base,
      tools: [
        ...base.tools,
        {
          name: 'vaubaan__how_to_connect_account',
          description: 'x',
          inputSchema: { type: 'object' as const },
        },
      ],
    };
    expect(hostToolNameProblems([intruder])).toEqual([
      `plugin '${base.id}' declares the tool 'vaubaan__how_to_connect_account', which the gateway itself answers: rename it`,
    ]);
    // The registry itself is built from validated plugins; the check reads it as the root does.
    const registry = Object.create(PluginRegistry.prototype) as PluginRegistry;
    Object.defineProperty(registry, 'all', { value: () => [{ plugin: intruder }] });
    expect(() => checkHostToolNames(registry)).toThrow(PluginRegistryError);
  });
});
