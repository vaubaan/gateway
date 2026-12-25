/**
 * The declared calls of a plugin page (website spec §2.3 section 5): each sample of the
 * plugin's `examples` split by its own `parts()` when the page is built, each part checked
 * against the declaration (`partIssues` of the SDK, the check a host runs), and what a
 * Careful label does with it — the gate the Careful template gives the part's action, from
 * its row (`TRUST_LEVEL_GATES`, `rowOf` of the policy engine). Nothing here writes a part,
 * a row or a gate by hand.
 *
 * A sample the plugin expects to be declined keeps the plugin's reason. The build fails, as
 * the plugin test kit fails, when a sample does not split into declared parts, when one
 * expected to be declined gives parts, or when `parts()` throws.
 */
import {
  partIssues,
  samplePartsAccount,
  type ActionDeclaration,
  type PartsOutcome,
  type ResourceType,
  type SampleCall,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import {
  ALWAYS_ASKED,
  gateWordOf,
  rowOf,
  TRUST_LEVEL_GATES,
  type GateWord,
} from '@vaubaan/policy-engine';

/** One part of a declared call: a resource, an action on its type, and what Careful does. */
export interface PartInfo {
  /** The resource type of the resource. */
  readonly type: string;
  /** The resource's ref at the service, as the plugin names it. */
  readonly resource: string;
  readonly action: string;
  /** What a label written by the Careful template does with the part's action. */
  readonly careful: GateWord;
}

export interface ExampleInfo {
  readonly tool: string;
  /** The tool's title when the plugin gives one, else its name. */
  readonly title: string;
  /** 1-based rank of this sample among the samples of its tool. */
  readonly sample: number;
  readonly args: Readonly<Record<string, unknown>>;
  /** The parts the plugin split the call into, in its order; empty when it declined it. */
  readonly parts: readonly PartInfo[];
  /** The plugin's reason, for a sample it is expected to decline; `null` otherwise. */
  readonly declined: string | null;
}

/** A declared call does not split as the page would show it. */
export class ExampleError extends Error {
  readonly pluginId: string;
  readonly findings: readonly string[];

  constructor(pluginId: string, findings: readonly string[]) {
    super(`plugin '${pluginId}': its examples do not split:\n  - ${findings.join('\n  - ')}`);
    this.name = 'ExampleError';
    this.pluginId = pluginId;
    this.findings = findings;
  }
}

/** What the page needs of an SDK 6 plugin to split its examples. */
export interface SplittingDeclaration {
  readonly resourceTypes: readonly ResourceType[];
  readonly actions: readonly ActionDeclaration[];
  readonly toolActions: Readonly<Record<string, readonly string[]>>;
  readonly parts: NonNullable<ServicePlugin['parts']>;
}

/** The gate the Careful template gives an action, as the word class the page draws. */
export function carefulGateOf(action: Pick<ActionDeclaration, 'facts' | 'alwaysAsks'>): GateWord {
  const gate =
    action.alwaysAsks === true ? ALWAYS_ASKED : TRUST_LEVEL_GATES.careful[rowOf(action.facts)];
  return gate === null ? 'off' : gateWordOf(gate);
}

function split(
  declaration: SplittingDeclaration,
  tool: string,
  sample: SampleCall,
): PartsOutcome | { readonly threw: string } {
  try {
    return declaration.parts(tool, sample.args, sample.resources ?? [], samplePartsAccount(sample));
  } catch (error) {
    return { threw: error instanceof Error ? error.name : 'an error' };
  }
}

/**
 * The declared calls of a plugin, in the order it declares them, each split by its parts.
 * Throws `ExampleError` with every finding when one sample does not split as declared.
 */
export function splitExamples(
  plugin: Pick<ServicePlugin, 'id' | 'examples' | 'toolTitles' | 'creatingTools'>,
  declaration: SplittingDeclaration,
): ExampleInfo[] {
  const actions = new Map(declaration.actions.map((action) => [action.id, action]));
  const findings: string[] = [];
  const examples: ExampleInfo[] = [];
  for (const [tool, samples] of Object.entries(plugin.examples ?? {})) {
    samples.forEach((sample, i) => {
      const where = `'${tool}' sample #${i + 1}`;
      const outcome = split(declaration, tool, sample);
      if ('threw' in outcome) {
        findings.push(`${where}: parts() threw ${outcome.threw}`);
        return;
      }
      const base = {
        tool,
        title: plugin.toolTitles?.[tool] ?? tool,
        sample: i + 1,
        args: sample.args,
      };
      if ('declined' in outcome) {
        if (sample.expectDenied === true) {
          examples.push({ ...base, parts: [], declined: outcome.declined });
        } else {
          findings.push(`${where}: the plugin declined it (${outcome.declined})`);
        }
        return;
      }
      if (sample.expectDenied === true) {
        findings.push(`${where}: expected to be declined, split into ${outcome.parts.length}`);
        return;
      }
      const issues = partIssues(outcome, tool, {
        ...declaration,
        ...(plugin.creatingTools ? { creatingTools: plugin.creatingTools } : {}),
      });
      if (issues.length > 0) {
        findings.push(...issues.map((issue) => `${where}: ${issue}`));
        return;
      }
      examples.push({
        ...base,
        parts: outcome.parts.map((part) => {
          const action = actions.get(part.action);
          return {
            type: part.type,
            resource: part.resource,
            action: part.action,
            careful: action ? carefulGateOf(action) : 'off',
          };
        }),
        declined: null,
      });
    });
  }
  if (findings.length > 0) throw new ExampleError(plugin.id, findings);
  return examples;
}
