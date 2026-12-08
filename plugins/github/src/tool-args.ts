/**
 * Arguments shared by the tool declarations of the `github` service (`tools.ts`,
 * `deploy-tools.ts`) : the repository, and the page of a listing GitHub paginates.
 */

import { MAX_PER_PAGE } from './call.ts';

export const repoArgs = {
  owner: { type: 'string', description: 'Repository owner (user or org).' },
  repo: { type: 'string', description: 'Repository name.' },
};

/** `per_page` and `page` of a listing GitHub paginates. */
export const pageArgs = {
  per_page: {
    type: 'number',
    minimum: 1,
    maximum: MAX_PER_PAGE,
    description: `Items per page (default 30, at most ${MAX_PER_PAGE}).`,
  },
  page: { type: 'number', minimum: 1, description: 'Page number, from 1 (default 1).' },
};
