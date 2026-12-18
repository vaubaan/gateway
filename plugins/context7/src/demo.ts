/**
 * The demo data and use cases of the `context7` plugin (SDK 6, `definePluginDemo`): what the
 * test kit replays to size the default limits (risk model §4.6). Invented: no real teamspace.
 */
import { ACCOUNT_ROOT_REF, definePluginDemo } from '@vaubaan/plugin-sdk';

import { INDEX_DISPLAY_NAME } from './execute.ts';
import { INDEX_REF, TOOL } from './identity.ts';
import { INDEX_TYPE, TEAMSPACE_TYPE } from './parts.ts';

const resolve = (libraryName: string, query: string) => ({
  tool: TOOL.resolveLibraryId,
  args: { libraryName, query },
});
const query = (libraryId: string, q: string) => ({
  tool: TOOL.queryDocs,
  args: { libraryId, query: q },
});

export const context7Demo = definePluginDemo({
  resources: [
    { type: TEAMSPACE_TYPE, ref: ACCOUNT_ROOT_REF, name: 'Northwind Labs' },
    { type: INDEX_TYPE, ref: INDEX_REF, name: INDEX_DISPLAY_NAME, parent: ACCOUNT_ROOT_REF },
  ],
  useCases: [
    {
      id: 'check-an-api-while-coding',
      title: 'Find a library and read how one of its APIs works, while coding',
      runsPerBusyDay: 50,
      calls: [
        resolve('Next.js', 'app router middleware'),
        query('/vercel/next.js', 'middleware matcher'),
        query('/vercel/next.js', 'redirect from middleware'),
      ],
    },
    {
      id: 'upgrade-a-dependency',
      title: 'Read the migration notes of a version before upgrading a dependency',
      runsPerBusyDay: 3,
      calls: [
        resolve('Prisma', 'upgrade guide'),
        query('/prisma/prisma', 'breaking changes in version 6'),
        query('/prisma/prisma', 'migrate an existing schema'),
        query('/prisma/prisma', 'client generator options'),
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default context7Demo;
