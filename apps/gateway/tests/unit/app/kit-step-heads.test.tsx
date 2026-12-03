/**
 * The heads of the setup kit's steps. The 20 px size belongs to the step mark
 * itself: an alternative ("Or add it to Codex", "Or add it to Claude Desktop"…) has
 * no mark, and a size given to "the first child of the head" squeezed its title into
 * a 20 px column, one word per line, over the next step.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { KitSteps } from '@/app/(app)/missions/bootstrap-kit-view';
import type { BootstrapKit } from '@/server/missions/bootstrap-kit';

const KIT: BootstrapKit = {
  endpoint: 'https://gw.example/mcp',
  env: "export VAUBAAN_MISSION_TOKEN='vbn_live_x'",
  mcp_json: '{}',
  claude_code: 'claude mcp add …',
  codex: 'mkdir -p ~/.codex; …',
  claude_desktop: '/missions/m1/claude-desktop.mcpb',
  agent_instructions: '## Vaubaan mission',
  agent_instructions_short: 'Vaubaan mission',
  git: null,
  verify: 'curl …',
  reveals_secret: true,
};

/**
 * Each step head of the kit: its own classes, the class of its first element and of its
 * title, and the title's text. A head holds spans and a title only, no nested `div`.
 */
function heads(html: string): { head: string; first: string; title: string; text: string }[] {
  return [...html.matchAll(/<div class="(vb-missions-kitHead[^"]*)">(.*?)<\/div>/g)].map(
    ([, head = '', inner = '']) => {
      const title = /<h3 class="([^"]*)">([^<]*)<\/h3>/.exec(inner);
      return {
        head,
        first: /^<\w+ class="([^"]*)"/.exec(inner)?.[1] ?? '',
        title: title?.[1] ?? '',
        text: title?.[2] ?? '',
      };
    },
  );
}

describe('the heads of the setup kit', () => {
  const all = heads(renderToStaticMarkup(<KitSteps kit={KIT} />));

  it('carries numbered steps and alternatives without a number', () => {
    expect(all.map((h) => h.text)).toEqual([
      'Add it to Claude Code',
      'Or add it to Codex',
      'Or add it to Claude Desktop',
      'Or, for another agent, put the key in its environment',
      '…and point it at the gateway',
      'Tell the agent what it has',
      'Check it works',
    ]);
  });

  it('sizes no child by its rank, so a title that comes first keeps its width', () => {
    for (const { head } of all) expect(head).not.toMatch(/first-child/);
  });

  it('gives the 20 px size to the step mark, and none to a title', () => {
    for (const { first, title, text } of all) {
      const alternative = text.startsWith('Or') || text.startsWith('…');
      if (alternative) expect(first).toBe(title);
      else expect(first).toMatch(/\bsize-5\b/);
      expect(title).not.toMatch(/\bsize-|\bw-\[|\bh-\[/);
    }
  });
});
