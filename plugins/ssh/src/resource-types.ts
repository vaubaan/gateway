/**
 * The resource tree of the `ssh` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the login the key opens; the host it reaches is under it, and every action
 * sits on the host: nothing reaches the login itself. Users sort hosts by name (`prod-*`).
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

/** The root type: the SSH login the key opens, `user@host:port`. */
export const LOGIN_TYPE = 'login';
/** The one type a call acts on: the host the login reaches. */
export const HOST_TYPE = 'host';

export const sshResourceTypes: readonly ResourceType[] = [
  { id: LOGIN_TYPE, word: { one: 'login', other: 'logins' } },
  {
    id: HOST_TYPE,
    example: 'prod-*',
    word: { one: 'host', other: 'hosts' },
    parent: LOGIN_TYPE,
    narrative:
      'Commands run on the host. A read of the allow-list changes nothing; reading a file that holds credentials is its own action. Any other command writes, and a restart, a destructive command, a package install or sudo each add an action of their own, because each reaches further than the file it touches.',
  },
];
