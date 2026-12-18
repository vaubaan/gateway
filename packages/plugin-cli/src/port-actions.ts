/**
 * `vaubaan-plugin port-actions` — writes `src/actions.yaml` from `src/risk-catalog.yaml`
 * with the SDK's `portActions`, starts the porting table (`porting/action-ids.yaml`: the
 * fallback, which « tombe »), and lists what the author settles by hand (intent "Port my
 * plugin's risk catalog to actions"). Goes with the 5.x contract.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  PORTING_TABLE_PATH,
  portActions,
  portingTableYaml,
  type PortedActions,
} from '@vaubaan/plugin-sdk/port-actions';

export class PortActionsError extends Error {}

/**
 * Writes `<plugin>/src/actions.yaml` from `<plugin>/src/risk-catalog.yaml`, and the porting
 * table beside `src/`; refuses to overwrite either unless `force`. Returns the written paths
 * and the notes.
 */
export function portActionsFile(options: {
  readonly pluginDir: string;
  readonly levels: Readonly<Record<string, string>>;
  readonly force: boolean;
}): { readonly files: readonly string[]; readonly notes: readonly string[] } {
  const source = join(options.pluginDir, 'src', 'risk-catalog.yaml');
  const file = join(options.pluginDir, 'src', 'actions.yaml');
  const table = join(options.pluginDir, ...PORTING_TABLE_PATH.split('/'));
  if (!existsSync(source)) throw new PortActionsError(`no risk catalog at ${source}`);
  for (const target of [file, table]) {
    if (existsSync(target) && !options.force) {
      throw new PortActionsError(`${target} exists: pass --force yes to write over it`);
    }
  }
  let ported: PortedActions;
  try {
    ported = portActions(readFileSync(source, 'utf8'), options.levels);
  } catch (err) {
    throw new PortActionsError(`${source}: ${err instanceof Error ? err.message : String(err)}`);
  }
  writeFileSync(file, ported.yaml);
  mkdirSync(dirname(table), { recursive: true });
  writeFileSync(table, portingTableYaml({ service: ported.service, formerIds: ported.formerIds }));
  return {
    files: [file, table],
    notes: [
      ...ported.notes,
      `${PORTING_TABLE_PATH}: add each merged or renamed id with the action that takes its place`,
    ],
  };
}
