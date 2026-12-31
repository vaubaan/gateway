/**
 * The exact parts of every sample of supabase's examples, in the order parts() gives them; `null`
 * for a sample the plugin declines (`expectDenied`). Generated once from the 5.x classifier
 * before its removal (lot 7, step 17b, option A, Refacto 2026-12-23), then read against
 * actions.yaml: the regression test of parts() once classify is gone. A change here is a
 * change of what a call needs, said in its commit.
 */
export const PINNED_PARTS: Readonly<
  Record<
    string,
    readonly (readonly (readonly [type: string, resource: string, action: string])[] | null)[]
  >
> = {
  supabase__list_projects: [[['account', 'account', 'supabase.list-projects']], null],
  supabase__get_project: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']],
    null,
    null,
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']],
  ],
  supabase__get_anon_key: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__list_tables: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__list_migrations: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__execute_sql: [
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-managed-schemas'],
    ],
    null,
  ],
  supabase__get_advisors: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__write_sql: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.bulk-row-write']],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.migration-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.bulk-row-write'],
    ],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.migration-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.db-role-write'],
    ],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.migration-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.extension-write'],
    ],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.migration-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.policy-write'],
    ],
    null,
  ],
  supabase__apply_migration: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.migration-write']],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.migration-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.bulk-row-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.policy-write'],
    ],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.migration-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.db-role-write'],
    ],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.migration-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.extension-write'],
    ],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.migration-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.bulk-row-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.policy-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.db-role-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.extension-write'],
    ],
    null,
    null,
  ],
  supabase__list_branches: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__get_branch: [[['project', 'hrrzrckpczvaugzjrlie', 'supabase.read-data']], null],
  supabase__delete_branch: [[['project', 'hrrzrckpczvaugzjrlie', 'supabase.branch-delete']], null],
  supabase__reset_branch: [
    [
      ['project', 'hrrzrckpczvaugzjrlie', 'supabase.branch-reset'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data'],
    ],
    null,
  ],
  supabase__list_buckets: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__get_storage_config: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__update_storage_config: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.storage-config-write']],
  ],
  supabase__create_bucket: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.bucket-write']], null],
  supabase__update_bucket: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.bucket-write']], null],
  supabase__delete_bucket: [
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.bucket-write'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.storage-bulk-object-write'],
    ],
  ],
  supabase__list_objects: [
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.storage-object-read'],
    ],
  ],
  supabase__upload_object: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.storage-object-write-one']],
    null,
  ],
  supabase__delete_object: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.storage-object-write-one']],
  ],
  supabase__create_signed_url: [
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.storage-object-read'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.storage-signed-url-read'],
    ],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.storage-object-read'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.storage-signed-url-read'],
    ],
    null,
    null,
  ],
  supabase__get_auth_config: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__update_auth_config: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-config-write']],
  ],
  supabase__list_sso_providers: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__get_sso_provider: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__create_sso_provider: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.sso-provider-write']],
    null,
  ],
  supabase__update_sso_provider: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.sso-provider-write']],
  ],
  supabase__delete_sso_provider: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.sso-provider-write']],
  ],
  supabase__list_third_party_auth: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__get_third_party_auth: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__create_third_party_auth: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.third-party-auth-write']],
  ],
  supabase__delete_third_party_auth: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.third-party-auth-write']],
  ],
  supabase__list_users: [
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-read-users'],
    ],
  ],
  supabase__get_user: [
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-read-users'],
    ],
    null,
  ],
  supabase__create_user: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-user-write-one']],
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-user-write-one']],
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-user-write-one']],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-user-write-one'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-user-credential-write'],
    ],
  ],
  supabase__update_user: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-user-write-one']],
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-user-write-one']],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-user-write-one'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-user-credential-write'],
    ],
  ],
  supabase__delete_user: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-user-write-one']],
    null,
  ],
  supabase__generate_link: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.auth-generate-link']],
    null,
  ],
  supabase__list_functions: [
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-read'],
    ],
  ],
  supabase__get_function: [
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-read'],
    ],
  ],
  supabase__get_function_body: [
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-read'],
    ],
  ],
  supabase__list_function_secrets: [[['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.read-data']]],
  supabase__create_function: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-body-write']],
  ],
  supabase__update_function: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-body-write']],
  ],
  supabase__delete_function: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-body-write']],
  ],
  supabase__deploy_function: [
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-deploy'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-body-write'],
    ],
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-deploy'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-body-write'],
    ],
  ],
  supabase__create_deploy_link: [
    [
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-deploy'],
      ['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.functions-body-write'],
    ],
    null,
    null,
  ],
  supabase__create_function_secrets: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.function-secret-write']],
    null,
    null,
  ],
  supabase__delete_function_secrets: [
    [['project', 'tlqgxnezmthbpzhdwxgi', 'supabase.function-secret-write']],
    null,
  ],
};
