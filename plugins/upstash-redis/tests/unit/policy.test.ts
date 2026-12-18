/**
 * The shipped catalog and missions written from its macro-actions, through the real engine.
 *
 * Each call goes the way the gateway takes it : the plugin classifies, then
 * `evaluateCall` intersects the slices with the loaded catalog and checks
 * them against the accepted risks of a mission written from macro-actions at
 * trust levels (`policyFromMacroActions`).
 *
 * Two rules are pinned here :
 *   - Upstash has no service label, so no risk is qualified : the owner's
 *     label on a database (`staging`, `prod`…) is what a mission holds, each
 *     holding with its own accepted risks, and the call touches the
 *     unqualified ids whatever the database is labelled ;
 *   - a mission allows and refuses what its macro-actions say, whichever tool
 *     carries the command (`DEL` through the generic `execute` tool needs
 *     `delete-data`, like the dedicated `del` tool).
 */
import { describe, expect, test } from 'vitest';

import { serviceLabelOnPath, type ServicePlugin, type Resource } from '@vaubaan/plugin-sdk';
import {
  envResolverFor,
  evaluateCall,
  indexCatalog,
  policyFromMacroActions,
} from '@vaubaan/plugin-sdk/testing';

import { upstashRedisPlugin } from '../../src/index.ts';
import { named } from './named.ts';

/** Typed as the contract, so the plugin is read the way the gateway reads it. */
const plugin: ServicePlugin = upstashRedisPlugin;

const indexed = indexCatalog(plugin.catalog);

type RiskDecision = ReturnType<typeof evaluateCall>;

function database(env?: string): Resource {
  return {
    service: 'upstash-redis',
    ref: `db-${env ?? 'unlabelled'}`,
    displayName: env ?? 'unlabelled',
    ...(env !== undefined ? { env } : {}),
  };
}

/**
 * The holdings below, each the accepted risks of one label a mission holds, written as
 * the creation form writes them.
 */
const MISSIONS = {
  /** Inspect : `peek` (a mission's holding on `prod`, say). */
  'read-only': policyFromMacroActions(upstashRedisPlugin, { peek: 'careful' }),
  /** Key writes and DEL ; at Careful the irreversible flush is left out (a holding on `staging`). */
  developer: policyFromMacroActions(upstashRedisPlugin, {
    peek: 'careful',
    write: 'careful',
    delete: 'careful',
  }),
  /** Everything, at Trusting. */
  operator: policyFromMacroActions(upstashRedisPlugin, {
    'list-databases': 'trusting',
    'create-databases': 'trusting',
    peek: 'trusting',
    write: 'trusting',
    delete: 'trusting',
    manage: 'trusting',
  }),
} as const;

/** The accepted risks of a mission, exactly as its lines list them. */
function acceptedBy(id: keyof typeof MISSIONS): ReadonlySet<string> {
  return new Set(MISSIONS[id].map((e) => e.risk_id));
}

/** The gate a mission's line gives a risk. */
function gateIn(id: keyof typeof MISSIONS, riskId: string): string | undefined {
  return MISSIONS[id].find((e) => e.risk_id === riskId)?.gate;
}

/** Classify, then decide — the two steps of `evaluateCallForMission`. */
function decide(
  accepted: ReadonlySet<string>,
  resource: Resource,
  tool: string,
  args: Record<string, unknown>,
): RiskDecision {
  const resources = [resource];
  const outcome = plugin.classify(tool, named(tool, args, resources), resources);
  if ('denied' in outcome) throw new Error(`classifier denied: ${outcome.denied}`);
  return evaluateCall({
    executed_slices: outcome.slices,
    accepted_risks: accepted,
    catalog: indexed,
    envResolver: envResolverFor(resources, serviceLabelOnPath(plugin.paths)),
  });
}

function missing(decision: RiskDecision): readonly string[] {
  if (decision.outcome !== 'denied') throw new Error('expected a refusal, the call was allowed');
  return decision.missing_risks;
}

const execute = (command: unknown) =>
  ['upstash_redis__execute', { command }] as [string, Record<string, unknown>];

/** Every risk of the catalog, the fallback included. */
const everything: ReadonlySet<string> = new Set(upstashRedisPlugin.catalog.risks.map((r) => r.id));

describe('the label of a database qualifies no risk', () => {
  const writes: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
    ['upstash_redis__set', { key: 'k', value: 'v' }, 'upstash-redis.write-data'],
    ['upstash_redis__hset', { key: 'h', fields: { f: 'v' } }, 'upstash-redis.write-data'],
    ['upstash_redis__expire', { key: 'k', seconds: 60 }, 'upstash-redis.write-data'],
    ['upstash_redis__del', { keys: ['k'] }, 'upstash-redis.delete-data'],
    [...execute(['SET', 'k', 'v']), 'upstash-redis.write-data'],
    [...execute(['DEL', 'k']), 'upstash-redis.delete-data'],
    [...execute(['FLUSHDB']), 'upstash-redis.flush-database'],
    [...execute(['EVAL', 'return 1', '0']), 'upstash-redis.execute-arbitrary'],
    ['upstash_redis__delete_database', {}, 'upstash-redis.delete-database'],
    ['upstash_redis__rename_database', { name: 'n' }, 'upstash-redis.modify-database'],
  ];

  for (const [tool, args, bareRisk] of writes) {
    test(`${tool} ${JSON.stringify(args)} touches ${bareRisk}, whatever the database is labelled`, () => {
      for (const db of [database(), database('prod'), database('dev')]) {
        expect(missing(decide(acceptedBy('read-only'), db, tool, args))).toContain(bareRisk);
        expect(decide(everything, db, tool, args).outcome).toBe('allowed');
      }
    });
  }

  test('reads pass on an unlabelled database', () => {
    const readOnly = acceptedBy('read-only');
    expect(decide(readOnly, database(), 'upstash_redis__get', { key: 'k' }).outcome).toBe(
      'allowed',
    );
    expect(decide(readOnly, database(), ...execute(['HGETALL', 'h'])).outcome).toBe('allowed');
    expect(decide(readOnly, database(), 'upstash_redis__get_database_stats', {}).outcome).toBe(
      'allowed',
    );
  });
});

describe('peek — inspect, no write', () => {
  const accepted = acceptedBy('read-only');

  test('allows the reads, through the dedicated tools and through execute', () => {
    for (const env of ['development', 'staging', 'prod']) {
      const db = database(env);
      expect(decide(accepted, db, 'upstash_redis__get', { key: 'k' }).outcome).toBe('allowed');
      expect(decide(accepted, db, 'upstash_redis__keys', { pattern: '*' }).outcome).toBe('allowed');
      expect(decide(accepted, db, 'upstash_redis__get_database', {}).outcome).toBe('allowed');
      expect(decide(accepted, db, ...execute(['GET', 'k'])).outcome).toBe('allowed');
      expect(
        decide(
          accepted,
          db,
          ...execute([
            ['GET', 'a'],
            ['TTL', 'a'],
          ]),
        ).outcome,
      ).toBe('allowed');
    }
  });

  test('the database list is not a read of a database : it needs "List databases", at root', () => {
    const db = database('prod');
    expect(missing(decide(accepted, db, 'upstash_redis__list_databases', {}))).toEqual([
      'upstash-redis.read-database-list',
    ]);
    const listing = new Set(
      policyFromMacroActions(upstashRedisPlugin, { 'list-databases': 'careful' }).map(
        (e) => e.risk_id,
      ),
    );
    expect(decide(listing, db, 'upstash_redis__list_databases', {}).outcome).toBe('allowed');
  });

  test('refuses every write', () => {
    const db = database('development');
    expect(missing(decide(accepted, db, 'upstash_redis__set', { key: 'k', value: 'v' }))).toEqual([
      'upstash-redis.write-data',
    ]);
    expect(missing(decide(accepted, db, ...execute(['DEL', 'k'])))).toEqual([
      'upstash-redis.write-data',
      'upstash-redis.delete-data',
    ]);
    expect(missing(decide(accepted, db, ...execute(['FLUSHALL'])))).toContain(
      'upstash-redis.flush-database',
    );
    expect(missing(decide(accepted, db, ...execute(['EVAL', 'return 1', '0'])))).toContain(
      'upstash-redis.execute-arbitrary',
    );
    expect(
      missing(decide(accepted, db, 'upstash_redis__create_database', { name: 'n', region: 'r' })),
    ).toEqual(['upstash-redis.create-database']);
    // A read hidden in a pipeline does not carry the write next to it.
    expect(
      missing(
        decide(
          accepted,
          db,
          ...execute([
            ['GET', 'a'],
            ['SET', 'a', 'v'],
          ]),
        ),
      ),
    ).toEqual(['upstash-redis.write-data']);
  });
});

describe('peek, write and delete at Careful — key-level writes and targeted DEL', () => {
  const accepted = acceptedBy('developer');

  for (const env of ['development', 'staging']) {
    test(`on ${env} : key writes and DEL are allowed, by either tool`, () => {
      const db = database(env);
      expect(decide(accepted, db, 'upstash_redis__set', { key: 'k', value: 'v' }).outcome).toBe(
        'allowed',
      );
      expect(decide(accepted, db, 'upstash_redis__expire', { key: 'k', seconds: 60 }).outcome).toBe(
        'allowed',
      );
      expect(decide(accepted, db, 'upstash_redis__del', { keys: ['a', 'b'] }).outcome).toBe(
        'allowed',
      );
      expect(decide(accepted, db, ...execute(['INCR', 'counter'])).outcome).toBe('allowed');
      expect(decide(accepted, db, ...execute(['DEL', 'a', 'b'])).outcome).toBe('allowed');
      expect(decide(accepted, db, ...execute(['EXPIRE', 'k', '0'])).outcome).toBe('allowed');
    });

    test(`on ${env} : no FLUSH, no arbitrary command, no database management`, () => {
      const db = database(env);
      expect(missing(decide(accepted, db, ...execute(['FLUSHDB'])))).toEqual([
        'upstash-redis.flush-database',
      ]);
      for (const command of [
        ['EVAL', "return redis.call('FLUSHALL')", '0'],
        ['CONFIG', 'SET', 'maxmemory', '0'],
        ['FROBNICATE'],
        [],
      ]) {
        expect(missing(decide(accepted, db, ...execute(command)))).toEqual([
          'upstash-redis.execute-arbitrary',
        ]);
      }
      expect(missing(decide(accepted, db, 'upstash_redis__delete_database', {}))).toEqual([
        'upstash-redis.delete-database',
      ]);
      expect(
        missing(decide(accepted, db, 'upstash_redis__rename_database', { name: 'n' })),
      ).toEqual(['upstash-redis.modify-database']);
      // One forbidden command refuses the whole pipeline.
      expect(
        missing(decide(accepted, db, ...execute([['SET', 'k', 'v'], ['DEL', 'j'], ['FLUSHDB']]))),
      ).toEqual(['upstash-redis.flush-database']);
    });
  }
});

describe('every macro-action at Trusting — everything, each command under the risk that names it', () => {
  const accepted = acceptedBy('operator');

  test('allows every class of command, whatever the database is labelled', () => {
    for (const env of ['development', 'staging', 'prod']) {
      const db = database(env);
      for (const command of [
        ['GET', 'k'],
        ['SET', 'k', 'v'],
        ['DEL', 'k'],
        ['FLUSHDB'],
        ['EVAL', 'return 1', '0'],
        [['MULTI'], ['SET', 'k', 'v'], ['DEL', 'j'], ['EXEC']],
      ]) {
        expect(
          decide(accepted, db, ...execute(command)).outcome,
          `${env} ${JSON.stringify(command)}`,
        ).toBe('allowed');
      }
      expect(decide(accepted, db, 'upstash_redis__delete_database', {}).outcome).toBe('allowed');
      expect(decide(accepted, db, 'upstash_redis__rename_database', { name: 'n' }).outcome).toBe(
        'allowed',
      );
    }
  });

  test('never the fallback : an operator mission holds no uncategorized write', () => {
    expect([...accepted].some((id) => id.includes('uncategorized'))).toBe(false);
  });

  // M5 : at Trusting `write-data` is `auto`, `delete-data` is behind
  // approval. A DEL must touch the gated risk whichever tool carries it,
  // or the approval is skipped by choosing the other tool.
  test('a DEL touches the approval-gated delete-data, through del and through execute', () => {
    const gateOf = (riskId: string) => gateIn('operator', riskId);
    expect(gateOf('upstash-redis.write-data')).toBe('auto');
    expect(gateOf('upstash-redis.delete-data')).toBe('approval');

    const prod = database('prod');
    const calls: ReadonlyArray<[string, Record<string, unknown>]> = [
      ['upstash_redis__del', { keys: ['a', 'b', 'c'] }],
      execute(['DEL', 'a', 'b', 'c']),
      execute(['unlink', 'a']),
      execute(['GETDEL', 'a']),
      execute(['EXPIRE', 'a', '0']),
      ['upstash_redis__expire', { key: 'a', seconds: 0 }],
      execute([
        ['GET', 'a'],
        ['DEL', 'a'],
      ]),
    ];
    for (const [tool, args] of calls) {
      const decision = decide(accepted, prod, tool, args);
      expect(decision.outcome, `${tool} ${JSON.stringify(args)}`).toBe('allowed');
      expect(
        decision.outcome === 'allowed' && decision.risks_touched,
        `${tool} ${JSON.stringify(args)}`,
      ).toContain('upstash-redis.delete-data');
    }
  });

  test('with write-data alone, a DEL is refused by either tool', () => {
    const writeOnly = new Set([
      'upstash-redis.read-database-metadata',
      'upstash-redis.read-data',
      'upstash-redis.write-data',
    ]);
    const prod = database('prod');
    expect(decide(writeOnly, prod, ...execute(['SET', 'k', 'v'])).outcome).toBe('allowed');
    for (const [tool, args] of [
      ['upstash_redis__del', { keys: ['a', 'b', 'c'] }],
      execute(['DEL', 'a', 'b', 'c']),
      execute(['UNLINK', 'a']),
      execute(['GETDEL', 'a']),
      execute(['EXPIRE', 'a', '0']),
      ['upstash_redis__expire', { key: 'a', seconds: 0 }],
    ] as ReadonlyArray<[string, Record<string, unknown>]>) {
      expect(
        missing(decide(writeOnly, prod, tool, args)),
        `${tool} ${JSON.stringify(args)}`,
      ).toEqual(['upstash-redis.delete-data']);
    }
  });

  test('write-data alone cannot make a key go away: no time to live, no move', () => {
    // The defect: `EXPIRE k 1` deleted any key for a mission that could only write.
    const db = database('staging');
    const writeOnly = new Set(['upstash-redis.read-data', 'upstash-redis.write-data']);
    const both = new Set([...writeOnly, 'upstash-redis.delete-data']);
    const disguised: [string, Record<string, unknown>][] = [
      execute(['EXPIRE', 'k', '1']),
      execute(['PEXPIRE', 'k', '1']),
      execute(['SET', 'k', 'v', 'EX', '1']),
      execute(['SETEX', 'k', '1', 'v']),
      execute(['RENAME', 'k', 'trash']),
      execute(['LMOVE', 'l', 'trash', 'LEFT', 'RIGHT']),
      execute(['SMOVE', 's', 'trash', 'm']),
      execute(['RPOPLPUSH', 'l', 'trash']),
      [
        'upstash_redis__execute',
        {
          command: [
            ['SET', 'k', 'v'],
            ['EXPIRE', 'k', '1'],
          ],
        },
      ],
      ['upstash_redis__expire', { key: 'k', seconds: 1 }],
      ['upstash_redis__set', { key: 'k', value: 'v', ex: 1 }],
      ['upstash_redis__set', { key: 'k', value: 'v', px: 1 }],
    ];
    for (const [tool, args] of disguised) {
      const label = JSON.stringify(args);
      expect(missing(decide(writeOnly, db, tool, args)), label).toEqual([
        'upstash-redis.delete-data',
      ]);
      expect(decide(both, db, tool, args).outcome, label).toBe('allowed');
    }
    // What write-data alone still does: values that stay.
    for (const [tool, args] of [
      execute(['SET', 'k', 'v']),
      execute(['SET', 'k', 'v', 'KEEPTTL']),
      execute(['INCR', 'n']),
      execute(['PERSIST', 'k']),
      ['upstash_redis__set', { key: 'k', value: 'v' }],
    ] as [string, Record<string, unknown>][]) {
      expect(decide(writeOnly, db, tool, args).outcome, JSON.stringify(args)).toBe('allowed');
    }
  });

  test('arbitrary execution is behind approval at Trusting, like the FLUSH a script can run', () => {
    const gateOf = (riskId: string) => gateIn('operator', riskId);
    expect(gateOf('upstash-redis.flush-database')).toBe('approval');
    expect(gateOf('upstash-redis.execute-arbitrary')).toBe('approval');
  });
});
