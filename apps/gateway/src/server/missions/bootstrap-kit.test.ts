import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AUTH_FAILURE_REASONS } from '@vaubaan/gateway-core';
import { REFUSAL_CODES } from '@vaubaan/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  AGENT_LABEL_MAX_LENGTH,
  AGENT_LABEL_PUNCTUATION,
  buildBootstrapKit,
  codexServerName,
  ACCOUNT_REQUEST_LINE,
  SHORT_INSTRUCTIONS_MAX,
  MISSION_TOKEN_ENV,
  REFUSAL_GUIDANCE,
  TOKEN_STOPPED_GUIDANCE,
  type BootstrapKitInput,
} from './bootstrap-kit';

const SECRET = 'vbn_live_AbCd1234_0123456789abcdefghijABCDEFGHIJ01';

const INPUT: BootstrapKitInput = {
  instanceUrl: 'https://gateway.acme.example',
  mission: {
    name: 'Ship the billing page',
  },
  accounts: [
    {
      service_label: 'GitHub',
      display_name: 'acme-org',
      resources: [
        { ref: 'acme/app', env: 'prod' },
        { ref: 'acme/web', env: null },
      ],
    },
    { service_label: 'Gmail', display_name: 'ops mailbox', resources: [] },
  ],
  policy: [
    {
      risk_id: 'github.code-read',
      label: 'Read code',
      quota: 5000,
      gate: 'auto',
      period_seconds: 86_400,
    },
    {
      risk_id: 'github.merge-protected',
      label: 'Merge into a protected branch',
      quota: 3,
      gate: 'approval',
      period_seconds: 86_400,
    },
  ],
  token: { secret: SECRET },
};

describe('buildBootstrapKit', () => {
  const kit = buildBootstrapKit(INPUT);

  it('1 — puts the secret in the env var snippet, and only there', () => {
    expect(kit.env).toBe(`export ${MISSION_TOKEN_ENV}='${SECRET}'`);
    expect(kit.reveals_secret).toBe(true);
    expect(kit.mcp_json).not.toContain(SECRET);
    expect(kit.agent_instructions).not.toContain(SECRET);
    expect(kit.verify).not.toContain(SECRET);
  });

  it('2 — writes an MCP configuration with the instance URL and the variable by reference', () => {
    expect(JSON.parse(kit.mcp_json)).toEqual({
      mcpServers: {
        vaubaan: {
          type: 'http',
          url: 'https://gateway.acme.example/mcp',
          headers: { Authorization: 'Bearer ${VAUBAAN_MISSION_TOKEN}' },
        },
      },
    });
  });

  it('3 — says when an account holds a label: the items known now, and items labelled later join', () => {
    const whole = buildBootstrapKit({
      ...INPUT,
      accounts: [
        {
          service_label: 'Fly.io',
          display_name: 'acme-org',
          resources: [{ ref: 'acme-api', env: 'prod' }],
          holds: 'production',
        },
        { service_label: 'Fly.io', display_name: 'empty-org', resources: [], holds: 'staging' },
      ],
    }).agent_instructions;
    expect(whole).toContain(
      '- Fly.io "acme-org" — the label "production" (now: `acme-api` (prod)); a resource the account\'s rules put in it later is reached too, one they move out of it no longer is.',
    );
    expect(whole).toContain(
      '- Fly.io "empty-org" — the label "staging" (now: none known yet); a resource the account\'s rules put in it later is reached too, one they move out of it no longer is.',
    );
    expect(whole).toContain(
      "A resource this mission creates through the gateway lands where the account's rules place it: from your next call on, the mission reaches it when that label is one it picks",
    );
    expect(whole).not.toContain('tools of the account itself only');
  });

  it('3 — tells the agent its accounts, resource refs, accepted risks and budget', () => {
    const text = kit.agent_instructions;
    expect(text).toContain('## Vaubaan mission "Ship the billing page"');
    expect(text).toContain('- GitHub "acme-org" — `acme/app` (prod), `acme/web`');
    expect(text).toContain(
      '- Gmail "ops mailbox" — no resource (tools of the account itself only)',
    );
    expect(text).toContain('- `github.code-read` — Read code: 5000 per day, runs freely');
    expect(text).toContain(
      '- `github.merge-protected` — Merge into a protected branch: 3 per day, asks a user of the account first, each time',
    );
    expect(text).toContain('each restarts with its own period; the mission lasts until revoked');
    expect(text).toContain('the limits below are shared, they are not multiplied');
    // An account the mission lacks is asked for by calling on its resource; no tool asks for it.
    expect(text).toContain(ACCOUNT_REQUEST_LINE);
    expect(ACCOUNT_REQUEST_LINE).toContain('calling on it');
    expect(ACCOUNT_REQUEST_LINE).toContain('tell the person');
    expect(ACCOUNT_REQUEST_LINE).not.toContain('vaubaan__request_account');
  });

  it('3 — tells an orchestrator how to hand the mission to sub-agents and how each labels itself', () => {
    const text = kit.agent_instructions;
    expect(text).toContain('### Sub-agents and agent labels');
    // The same configuration and the same token, never one per agent.
    expect(text).toContain('hands its sub-agents this MCP configuration as is');
    // A key is a name, not an agent.
    expect(text).toContain('there is no key per agent');
    expect(text).toContain('A key is a name given on the mission');
    // Both carriers of the agent label the execution door reads, and which one wins.
    expect(text).toContain('`X-Vaubaan-Agent: <label>`');
    expect(text).toContain('`_meta.agent` wins');
    // The shape the door enforces, from the same constants.
    expect(text).toContain(`1 to ${AGENT_LABEL_MAX_LENGTH} characters`);
    for (const character of AGENT_LABEL_PUNCTUATION) expect(text).toContain(`\`${character}\``);
    expect(text).toContain('the call is served, unlabelled');
    expect(text).toContain('attribution only');
    expect(text).toContain('not an identity');
  });

  it('3 — says what to do on each structured refusal, and never to work around one', () => {
    for (const code of REFUSAL_CODES) {
      expect(kit.agent_instructions).toContain(`- \`${code}\` — ${REFUSAL_GUIDANCE[code]}`);
    }
    expect(REFUSAL_GUIDANCE['limit-reached']).toContain('give `request_url` to the human');
    expect(REFUSAL_GUIDANCE['approval-required']).toContain('Give `request_url` to the human');
    expect(REFUSAL_GUIDANCE['mission-revoked']).toContain('a new mission is needed');
    expect(REFUSAL_GUIDANCE['mission-revoked']).not.toMatch(/orphan|without access/);
    expect(REFUSAL_GUIDANCE['label-not-in-mission']).toContain(
      'an account disconnected, whose labels left the mission',
    );
    // "Grant this action" and "reach this resource" (spec §3.3 bis): give the URL, follow it.
    for (const code of ['action-not-granted', 'label-not-in-mission'] as const) {
      expect(REFUSAL_GUIDANCE[code]).toContain('`request_url`');
      expect(REFUSAL_GUIDANCE[code]).toContain('`vaubaan__request`');
    }
    // One answer wherever the resource is, Unsorted included (P852): the guidance says so.
    expect(REFUSAL_GUIDANCE['label-not-in-mission']).toContain('Unsorted');
    expect(REFUSAL_GUIDANCE['label-not-in-mission']).toContain('does not exist');
    expect(kit.agent_instructions).toContain('Never work around a refusal');
    expect(kit.agent_instructions).toContain('give that URL to the human as is');
  });

  it('3 — says whose token it is, that the budget is one for every holder, and who answers requests', () => {
    const text = kit.agent_instructions;
    expect(text).toContain('### Whose key this is');
    expect(text).toContain('This key has a name');
    expect(text).toContain('The tool `vaubaan__get_mission_catalog` tells you which');
    expect(text).toContain('`token.holder`');
    expect(text).toContain('`mission.creator`');
    expect(text).toContain('The limits are one for all of them');
    expect(text).toContain('answered by a user of the account it touches');
    // Read before the labels: the identity first, the declared refinement second.
    expect(text.indexOf('### Whose token this is')).toBeLessThan(
      text.indexOf('### Sub-agents and agent labels'),
    );
  });

  it('3 — says what to do when the token itself stops working, for every reason the door states', () => {
    const text = kit.agent_instructions;
    expect(text).toContain('### When the key itself stops working');
    expect(text).toContain('`error.data.reason`');
    for (const reason of AUTH_FAILURE_REASONS) {
      expect(text).toContain(`- \`${reason}\` — ${TOKEN_STOPPED_GUIDANCE[reason]}`);
      // Never a way around: each line ends with a human.
      expect(TOKEN_STOPPED_GUIDANCE[reason]).toMatch(/the human/);
    }
    // These are not refusal codes: the table of refusals is still the closed set.
    for (const reason of AUTH_FAILURE_REASONS) {
      expect((REFUSAL_CODES as readonly string[]).includes(reason)).toBe(false);
    }
  });

  it('3 — says what the `vaubaan__*` tools do, that they never act on this mission and lift no refusal', () => {
    const text = kit.agent_instructions;
    expect(text).toContain('### Missions prepared by an agent');
    expect(text).toContain('`vaubaan__*` tools');
    expect(text).toContain('never replaces its own key or stops itself');
    expect(text).toContain('They do not lift a refusal');
    // No second door any more.
    expect(text).not.toContain('/mcp/manage');
    // The section comes last: the refusal guidance is read first.
    expect(text.indexOf('### Missions prepared by an agent')).toBeGreaterThan(
      text.indexOf('### When a call is refused'),
    );
  });

  it('ends with a curl tools/list check that reads the variable', () => {
    expect(kit.verify).toContain("curl -sS 'https://gateway.acme.example/mcp'");
    expect(kit.verify).toContain('-H "Authorization: Bearer $VAUBAAN_MISSION_TOKEN"');
    expect(kit.verify).toContain('"method":"tools/list"');
  });

  it('shows the masked prefix on a revisited page', () => {
    const revisited = buildBootstrapKit({ ...INPUT, token: { prefix: 'AbCd1234' } });
    expect(revisited.env).toBe(`export ${MISSION_TOKEN_ENV}='vbn_live_AbCd1234_…'`);
    expect(revisited.reveals_secret).toBe(false);
  });

  it('keeps a sub-path of the public URL and drops a trailing slash', () => {
    const kitAtPath = buildBootstrapKit({
      ...INPUT,
      instanceUrl: 'https://tools.acme.example/gw/',
    });
    expect(kitAtPath.endpoint).toBe('https://tools.acme.example/gw/mcp');
  });
});

describe('the git step of the kit', () => {
  const github = {
    base: 'https://gateway.acme.example/git/github/',
    insteadOf: 'https://github.com/',
    repositories: ['acme/app', 'acme/web'],
  };
  const git = [github];

  it('is absent without a repository the instance serves', () => {
    expect(buildBootstrapKit(INPUT).git).toBeNull();
    expect(buildBootstrapKit({ ...INPUT, git: [] }).git).toBeNull();
    expect(buildBootstrapKit({ ...INPUT, git: [{ ...github, repositories: [] }] }).git).toBeNull();
    expect(buildBootstrapKit(INPUT).agent_instructions).not.toContain('### Git');
  });

  it('reads the key from the variable through a helper, never a URL or a store', () => {
    const kit = buildBootstrapKit({ ...INPUT, git });
    expect(kit.git).toContain(
      `git config --global 'credential.https://gateway.acme.example.helper'`,
    );
    expect(kit.git).toContain('password=$VAUBAAN_MISSION_TOKEN');
    expect(kit.git).not.toContain(SECRET);
    expect(kit.git).not.toMatch(/helper (store|cache)|@gateway/);
    expect(kit.git).toContain(
      `git config --global 'url.https://gateway.acme.example/git/github/.insteadOf' 'https://github.com/'`,
    );
    expect(kit.git).toContain(`git clone 'https://gateway.acme.example/git/github/acme/app.git'`);
    expect(kit.git).toContain(`git clone 'https://gateway.acme.example/git/github/acme/web.git'`);
  });

  it('offers no rewrite when the plugin names no service prefix', () => {
    const kit = buildBootstrapKit({ ...INPUT, git: [{ ...github, insteadOf: null }] });
    expect(kit.git).not.toContain('insteadOf');
  });

  it('rewrites each service to its own path, with one credential helper for the instance', () => {
    const kit = buildBootstrapKit({
      ...INPUT,
      git: [
        github,
        {
          base: 'https://gateway.acme.example/git/gitea/',
          insteadOf: 'https://gitea.acme.example/',
          repositories: ['ops/infra'],
        },
      ],
    });
    expect(kit.git?.match(/credential\./g)).toHaveLength(1);
    expect(kit.git).toContain(
      `git config --global 'url.https://gateway.acme.example/git/gitea/.insteadOf' 'https://gitea.acme.example/'`,
    );
    expect(kit.git).toContain(`git clone 'https://gateway.acme.example/git/gitea/ops/infra.git'`);
    expect(kit.agent_instructions).toContain(
      '`https://gateway.acme.example/git/gitea/ops/infra.git`',
    );
  });

  it('tells the agent how git is decided and what to do with a refusal', () => {
    const text = buildBootstrapKit({ ...INPUT, git }).agent_instructions;
    expect(text).toContain('### Git');
    expect(text).toContain('`https://gateway.acme.example/git/github/acme/app.git`');
    expect(text).toContain('every ref of it');
    expect(text).toContain('push exactly the same commits again');
  });
});

describe('/agent-bootstrap.md', () => {
  const page = readFileSync(
    fileURLToPath(new URL('../../app/agent-bootstrap.md/content.md', import.meta.url)),
    'utf8',
  );

  it('documents every structured refusal and the rule never to work around one', () => {
    for (const code of REFUSAL_CODES) expect(page).toContain(`\`${code}\``);
    expect(page).toContain('Never work around a refusal');
    expect(page).toContain('`request_url`');
    expect(page).toContain('`request_url`');
  });

  it('describes the Vaubaan account: its tools, the self rule, what it never does', () => {
    expect(page).toContain('## 7. Preparing missions: the Vaubaan account');
    expect(page).not.toContain('/mcp/manage');
    for (const tool of [
      'list_my_accounts',
      'get_catalog',
      'list_my_missions',
      'preview_mission',
      'issue_mission',
      'rotate_mission_token',
      'revoke_mission',
    ]) {
      expect(page).toContain(`\`vaubaan__${tool}\``);
    }
    expect(page).toContain('`vaubaan-account-not-allowed`');
    expect(page).toContain('`self-not-allowed`');
    expect(page).toContain('**never** answer a request');
  });

  it('explains sub-agents and the agent label as the door applies them', () => {
    expect(page).toContain('same endpoint, same\n`VAUBAAN_MISSION_TOKEN`');
    expect(page).toContain('"X-Vaubaan-Agent": "sub-agent-2"');
    expect(page).toContain('`_meta.agent` wins');
    expect(page).toContain(`1 to ${AGENT_LABEL_MAX_LENGTH} characters`);
    for (const character of AGENT_LABEL_PUNCTUATION) expect(page).toContain(`\`${character}\``);
    expect(page).toContain('attribution only');
    expect(page).toContain('reserves no share of the limits');
  });

  it('says that a key is a name, that the limits are one set, and what a stopped key means', () => {
    expect(page).toContain('carries a **name**');
    expect(page).not.toMatch(/orphan|teammate|`member`/);
    expect(page).toContain('## 4. One set of limits, however many agents or keys');
    expect(page).toContain('`token.holder`');
    expect(page).toContain('`mission.creator`');
    for (const reason of AUTH_FAILURE_REASONS) expect(page).toContain(`\`${reason}\``);
    expect(page).toContain('Never look for another key to continue.');
  });

  it('documents the git remote: the helper, every ref decided, the replay, what is refused', () => {
    expect(page).toContain('## 8. Git');
    expect(page).toContain('git_remote');
    expect(page).toContain('every ref of it');
    expect(page).toContain('exactly the same commits');
    expect(page).toContain('Git LFS');
  });

  it('refers to the key by its variable and names no instance', () => {
    expect(page).toContain(`Bearer \${${MISSION_TOKEN_ENV}}`);
    expect(page).not.toMatch(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/);
    expect(page).not.toMatch(/vbn_live_[A-Za-z0-9]{8}_/);
  });
});

describe('the short form handed in the MCP handshake (spec §4.4)', () => {
  it('says what a mission is, its accounts, how to read a refusal, how to follow a request, and where the whole text is', () => {
    const short = buildBootstrapKit(INPUT).agent_instructions_short;
    expect(short).toContain(`You are working on the Vaubaan mission "${INPUT.mission.name}"`);
    expect(short).toContain('A mission is what a person allows you to do');
    for (const account of INPUT.accounts) expect(short).toContain(account.display_name);
    expect(short).toContain('`approval-required`');
    expect(short).toContain('`vaubaan__request`');
    expect(short).toContain('give it to the person as it is');
    expect(short).toContain('a `reason` to tell the person why');
    expect(short).toContain('a `timeout_seconds` to wait');
    expect(short).toContain(ACCOUNT_REQUEST_LINE);
    expect(short).toContain('Never work around a refusal');
    // The catalog is read through a tool, not by taking the key out into a script.
    expect(short).toContain('The tool `vaubaan__get_mission_catalog` gives the resources');
    expect(short).not.toContain('/mcp/catalog');
    expect(short).toContain('`instructions`');
    expect(short.length).toBeLessThanOrEqual(SHORT_INSTRUCTIONS_MAX);
  });

  it('stays under its limit, with margin under 4,096, whatever the mission holds', () => {
    expect(SHORT_INSTRUCTIONS_MAX).toBeLessThanOrEqual(3_500);
    const huge = buildBootstrapKit({
      ...INPUT,
      mission: { ...INPUT.mission, name: 'N'.repeat(500) },
      accounts: Array.from({ length: 200 }, (_, i) => ({
        service_label: `Service ${'s'.repeat(80)} ${i}`,
        display_name: `Account ${'a'.repeat(200)} ${i}`,
        resources: Array.from({ length: 50 }, (_, r) => ({
          ref: `organisation-${i}/repository-${'r'.repeat(120)}-${r}`,
          env: 'production',
        })),
      })),
    }).agent_instructions_short;
    expect(huge.length).toBeLessThanOrEqual(SHORT_INSTRUCTIONS_MAX);
    // What does not fit is counted and left to the catalog; the guidance is never cut.
    expect(huge).toMatch(/- and \d+ more: see the catalog\./);
    expect(huge).toContain('Never work around a refusal');
    expect(huge).toContain('`approval-required`');
  });

  it('says so when the mission holds no account', () => {
    const none = buildBootstrapKit({ ...INPUT, accounts: [] }).agent_instructions_short;
    expect(none).toContain('this mission holds no account now');
  });
});

describe('the one line per coding agent (ADR mission-key-reaches-an-agent-through-its-own-secret-store)', () => {
  const kit = buildBootstrapKit(INPUT);

  it('adds the mission to Claude Code at its default scope, the key in the header, no project file', () => {
    expect(kit.claude_code).toBe(
      `claude mcp add --transport http vaubaan '${kit.endpoint}' --header 'Authorization: Bearer ${SECRET}'`,
    );
    // The default scope writes in ~/.claude.json: the line never asks for the project's.
    expect(kit.claude_code).not.toContain('--scope');
  });

  it('adds the mission to Codex with one line, in Codex’s own configuration', () => {
    expect(kit.codex).not.toContain('\n');
    expect(kit.codex).toContain(`[mcp_servers.${codexServerName(INPUT.mission.name)}]`);
    expect(kit.codex).toContain('~/.codex/config.toml');
    expect(kit.codex).toContain(`Bearer ${SECRET}`);
  });

  describe('the Codex line, run in a shell', () => {
    let home: string;
    const run = (line: string): string =>
      execFileSync('sh', ['-c', line], {
        env: { ...process.env, HOME: home },
        encoding: 'utf8',
      }).trim();
    const config = (): string => readFileSync(join(home, '.codex', 'config.toml'), 'utf8');

    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), 'vaubaan-codex-'));
    });
    afterEach(() => {
      rmSync(home, { recursive: true, force: true });
    });

    it('writes the table once, and running it again changes nothing', () => {
      expect(run(kit.codex)).toBe('Vaubaan: mission added to Codex.');
      const written = config();
      expect(written).toBe(
        [
          '',
          `[mcp_servers.${codexServerName(INPUT.mission.name)}]`,
          `url = "${kit.endpoint}"`,
          `http_headers = { "Authorization" = "Bearer ${SECRET}" }`,
          '',
        ].join('\n'),
      );
      expect(run(kit.codex)).toBe('Vaubaan: this mission is already in Codex.');
      expect(config()).toBe(written);
    });

    it('keeps what Codex already holds, and adds a second mission beside the first', () => {
      mkdirSync(join(home, '.codex'));
      writeFileSync(join(home, '.codex', 'config.toml'), 'model = "o"\n');
      run(kit.codex);
      const other = buildBootstrapKit({
        ...INPUT,
        mission: { ...INPUT.mission, name: 'Another mission' },
      });
      expect(run(other.codex)).toBe('Vaubaan: mission added to Codex.');
      expect(config().startsWith('model = "o"\n')).toBe(true);
      expect(config().match(/^\[mcp_servers\./gm)).toHaveLength(2);
    });

    it('says so, and writes nothing, when the table is there with another key', () => {
      run(kit.codex);
      const written = config();
      const replaced = buildBootstrapKit({
        ...INPUT,
        token: { secret: 'vbn_live_ZzZz9999_0123456789abcdefghijABCDEFGHIJ99' },
      });
      expect(run(replaced.codex)).toContain('with another key. Remove that table');
      expect(config()).toBe(written);
    });
  });

  it('names a Codex server by a bare TOML key, whatever the mission is called', () => {
    expect(codexServerName('Read code')).toBe('vaubaan-read-code');
    expect(codexServerName('  Été — déploiement "prod" [1] ')).toMatch(/^vaubaan-[a-z0-9-]+$/);
    expect(codexServerName('…')).toBe('vaubaan');
    expect(codexServerName('x'.repeat(200)).length).toBeLessThanOrEqual(48);
  });

  it('shows the key once: a page opened later carries its masked form in both lines', () => {
    const later = buildBootstrapKit({ ...INPUT, token: { prefix: 'AbCd1234' } });
    for (const line of [later.claude_code, later.codex]) {
      expect(line).not.toContain(SECRET);
      expect(line).toContain('AbCd1234');
    }
  });

  it('keeps the key out of the configuration a team commits', () => {
    expect(kit.mcp_json).not.toContain(SECRET);
  });
});
