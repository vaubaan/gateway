/**
 * `assertLevelsMatchExamples` (SDK 5.0.0): the kit's face of `levelFindings`, which
 * `definePlugin` already runs on a plugin declaring examples.
 */
import type { ServicePlugin } from '../plugin.ts';
import { levelFindings, type LevelOptions } from '../level-proof.ts';
import type { ToolSamples } from '../samples.ts';
import { PluginAssertionError } from './assertions.ts';

export { levelFindings, type LevelOptions } from '../level-proof.ts';

/** Each permission an example touches, at a level its group declares; throws the findings. */
export function assertLevelsMatchExamples(
  plugin: ServicePlugin,
  samples: ToolSamples | undefined = plugin.examples,
  options: LevelOptions = {},
): void {
  const findings = levelFindings(plugin, samples, options);
  if (findings.length > 0) {
    throw new PluginAssertionError(`levels of plugin '${plugin.id}'`, findings);
  }
}
