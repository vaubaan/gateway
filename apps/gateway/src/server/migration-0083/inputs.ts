/**
 * What the one migration of rights of the release (0083, lot 7 step 9) is written from: per
 * plugin, its SDK 6 types and actions, its 5.x ids, and its porting tables (docs/handbook/
 * plugin-sdk-6-porting.md, "The migration", "Stored types"). A frozen copy lives beside the
 * migration (`migrations/inputs/0083/inputs.json`): the generator reads only that copy, so the
 * migration's text never moves once applied, whatever becomes of the plugins and of their
 * `porting/` folders. Pure.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A resource type of a plugin, as the migration reads it. */
export interface TypeInputs {
  readonly id: string;
  /** Its parent type; `null`: the root. */
  readonly parent: string | null;
  /** Its refs are `<parent ref>:<name>` (`refUnderParent`). */
  readonly underParent: boolean;
  /** The people the calls name (`correspondentType`). */
  readonly correspondent: boolean;
}

/** One entry of a plugin's `porting/zone-labels.yaml`. */
export interface ZoneInputs {
  readonly label: string;
  readonly type: string;
  readonly source: 'metadata' | 'setting';
  readonly key: string;
  readonly action: string;
  readonly field: string;
  readonly formerIds: readonly string[];
}

/** One entry of a plugin's `porting/qualifiers.yaml`; a `name` rule is the field `name`. */
export interface QualifierInputs {
  readonly qualifier: string;
  readonly label: string;
  readonly type: string;
  readonly field: string;
  readonly value: string;
}

export interface PluginInputs {
  readonly types: readonly TypeInputs[];
  /** Each SDK 6 action and the type it is on. */
  readonly actions: Readonly<Record<string, string>>;
  /** The 5.x risk ids of the plugin's `src/risk-catalog.yaml`, its record of 5.x. */
  readonly ids5: readonly string[];
  /**
   * The 5.x ids whose entry was qualified (`qualified_by`, or a non-empty `acceptable_in_envs`)
   * in the plugin's catalog at v2.0.0-alpha.54: such a right held without a qualifier served no
   * call there (an id touched with an env is qualified, one without is refused). Report-only.
   */
  readonly envScoped5: readonly string[];
  /** `porting/action-ids.yaml`: an old id and the action taking its place; `null`: tombe. */
  readonly formerIds: Readonly<Record<string, string | null>>;
  readonly mostPermissive: Readonly<Record<string, readonly string[]>>;
  readonly grantWith: Readonly<Record<string, readonly string[]>>;
  readonly zones: readonly ZoneInputs[];
  readonly qualifiers: readonly QualifierInputs[];
  /** `porting/types.yaml`: a 5.x level stored on labels and resources, and its SDK 6 type. */
  readonly formerLevels: Readonly<Record<string, string>>;
  /**
   * The 5.x grant levels (`paths.grant`, kept until 5.x goes): a resource stored with no level
   * is of the grant's one level (migration 0063).
   */
  readonly grant5: readonly string[];
}

export interface Migration0083Inputs {
  /** By plugin id, sorted. */
  readonly plugins: Readonly<Record<string, PluginInputs>>;
}

export const FROZEN_INPUTS = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../migrations/inputs/0083/inputs.json',
);

export function readFrozenInputs(path: string = FROZEN_INPUTS): Migration0083Inputs {
  return JSON.parse(readFileSync(path, 'utf8')) as Migration0083Inputs;
}

/** The root type of a plugin: the one with no parent. */
export function rootOf(plugin: PluginInputs): string {
  const root = plugin.types.find((t) => t.parent === null);
  if (!root) throw new Error('a plugin without a root type');
  return root.id;
}
