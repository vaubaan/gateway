/**
 * Data model of the `github-org` service.
 *
 * Spec : docs/spec/gateway-risk-model.md §2, §7.2bis. Handbook :
 * docs/handbook/services/github-org.md.
 *
 * One plane, `actions` : the organization's two stores of Actions values (`secrets`,
 * `variables`; the organization itself is the account, never on a path), a secret and a
 * variable by name in its store. Virtual leaves : `set`, `delete`, and `access[<v>]`,
 * which repositories read it (`all`, `private`, `selected`).
 */

import type { DataModel } from '@vaubaan/plugin-sdk';

import { SERVICE_ID } from './identity.ts';

export const githubOrgDataModel: DataModel = {
  service: SERVICE_ID,
  planes: [
    {
      slug: 'actions',
      description: "An organization's Actions secrets and variables.",
      entities: [
        {
          name: 'actions',
          parent: null,
          cardinalities: ['one'],
          description:
            "One store of the organization's Actions values: `secrets` or `variables` (`/orgs/{org}/actions/<store>`).",
        },
        {
          name: 'secret',
          parent: 'actions',
          cardinalities: ['one'],
          description:
            "An organization secret, by its name (`actions[secrets].secret.R` lists the names, never a value). Set (`secret[<name>].set.W`, the value sealed with the organization's public key), deleted (`.delete.W`), or which repositories read it (`.access[all|private|selected].W`).",
        },
        {
          name: 'variable',
          parent: 'actions',
          cardinalities: ['one'],
          description:
            'An organization variable, by its name, read with its value. Written (`variable[<name>].set.W`), deleted (`.delete.W`), or which repositories read it (`.access[all|private|selected].W`).',
        },
      ],
    },
  ],
};
