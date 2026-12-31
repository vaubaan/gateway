/**
 * Snapshot of the `read-write` grants of the shipped plugins (decision of 2026-12-23, SDK 6.0).
 *
 * Since SDK 6.0 an action says nothing of read or write, so `definePlugin` refuses a
 * credential's `read-write` only where every tool it names is a git remote's fetch: the old
 * refusal of a `read-write` asked for tools that only read (read from the 5.x classifier) is
 * gone. On the day it went, the 28 shipped plugins declared these 39 `read-write` permissions and
 * scopes, none of them refused before or after. A change to one of them, or a new one, turns this
 * test red: the catalog review then checks by hand that no tool it names only reads
 * (handbook plugin-sdk, Traps), and this snapshot is updated in the same change. Meta Ads 3.0.0
 * added the 40th, `pages_manage_ads` (create_ad_creative builds a creative under a Page). The
 * S3-compatible storage plugin 0.1.0 added the 29th plugin and the 41st grant, R2's `Object Read &
 * Write` (put_object and delete_object write; its read tools sit under `Object Read`).
 *
 * It leaves with the intent "Say whether an action reads" (docs/intents/ship-a-plugin.md),
 * which brings the refusal back on a declared fact.
 */
import type { ServicePlugin } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

interface Grant {
  readonly at: string;
  readonly name: string;
  readonly tools: readonly string[];
}

const READ_WRITE_GRANTS: Readonly<Record<string, readonly Grant[]>> = {
  'cloudflare-dns': [
    {
      at: 'guide.permissions[1]',
      name: 'Zone \u00b7 Zone',
      tools: ['cloudflare_dns__delete_zone'],
    },
    {
      at: 'guide.permissions[2]',
      name: 'Zone \u00b7 DNS',
      tools: [
        'cloudflare_dns__create_record',
        'cloudflare_dns__delete_record',
        'cloudflare_dns__edit_dnssec',
        'cloudflare_dns__export_records',
        'cloudflare_dns__get_dnssec',
        'cloudflare_dns__get_record',
        'cloudflare_dns__import_records',
        'cloudflare_dns__list_records',
        'cloudflare_dns__update_record',
      ],
    },
    {
      at: 'guide.permissions[3]',
      name: 'Zone \u00b7 Zone Settings',
      tools: ['cloudflare_dns__edit_zone_settings', 'cloudflare_dns__get_zone_settings'],
    },
    {
      at: 'guide.permissions[4]',
      name: 'Zone \u00b7 Cache Purge',
      tools: ['cloudflare_dns__purge_cache'],
    },
  ],
  github: [
    {
      at: 'guide.permissions[0]',
      name: 'Actions',
      tools: [
        'github__cancel_workflow_run',
        'github__delete_artifact',
        'github__get_job_logs',
        'github__get_workflow_run',
        'github__list_environments',
        'github__list_pending_deployments',
        'github__list_run_artifacts',
        'github__list_workflow_jobs',
        'github__list_workflow_runs',
        'github__list_workflows',
        'github__read_artifact',
        'github__rerun_failed_jobs',
        'github__rerun_workflow_run',
        'github__run_workflow',
      ],
    },
    {
      at: 'guide.permissions[1]',
      name: 'Administration',
      tools: ['github__get_branch_protection', 'github__update_branch_protection'],
    },
    {
      at: 'guide.permissions[3]',
      name: 'Contents',
      tools: [
        'github__create_branch',
        'github__create_or_update_file',
        'github__create_release',
        'github__delete_file',
        'github__delete_release',
        'github__delete_release_asset',
        'github__get_commit',
        'github__get_file_contents',
        'github__get_latest_release',
        'github__get_release_by_tag',
        'github__git_fetch',
        'github__git_push',
        'github__list_branches',
        'github__list_commits',
        'github__list_releases',
        'github__merge_pull_request',
        'github__push_files',
        'github__search_code',
        'github__update_release',
        'github__upload_release_asset',
      ],
    },
    {
      at: 'guide.permissions[4]',
      name: 'Deployments',
      tools: [
        'github__list_deployment_statuses',
        'github__list_deployments',
        'github__review_pending_deployments',
      ],
    },
    {
      at: 'guide.permissions[5]',
      name: 'Issues',
      tools: [
        'github__add_issue_comment',
        'github__add_labels',
        'github__get_issue',
        'github__get_issue_comments',
        'github__list_issues',
        'github__search_issues',
        'github__update_issue',
      ],
    },
    {
      at: 'guide.permissions[7]',
      name: 'Pull requests',
      tools: [
        'github__create_pull_request',
        'github__get_pull_request',
        'github__get_pull_request_comments',
        'github__get_pull_request_files',
        'github__get_pull_request_reviews',
        'github__list_pull_requests',
        'github__merge_pull_request',
        'github__reply_to_pull_request_comment',
        'github__update_pull_request',
      ],
    },
    {
      at: 'guide.permissions[8]',
      name: 'Secrets',
      tools: ['github__delete_secret', 'github__list_secrets', 'github__set_secret'],
    },
    {
      at: 'guide.permissions[9]',
      name: 'Variables',
      tools: [
        'github__delete_variable',
        'github__get_variable',
        'github__list_variables',
        'github__set_variable',
      ],
    },
    {
      at: 'guide.permissions[10]',
      name: 'Workflows',
      tools: [
        'github__create_or_update_file',
        'github__delete_file',
        'github__git_push',
        'github__push_files',
      ],
    },
  ],
  'github-org': [
    {
      at: 'guide.permissions[1]',
      name: 'Secrets',
      tools: [
        'github_org__delete_secret',
        'github_org__list_secret_repositories',
        'github_org__list_secrets',
        'github_org__set_secret',
        'github_org__set_secret_repositories',
      ],
    },
    {
      at: 'guide.permissions[2]',
      name: 'Variables',
      tools: [
        'github_org__delete_variable',
        'github_org__get_variable',
        'github_org__list_variable_repositories',
        'github_org__list_variables',
        'github_org__set_variable',
        'github_org__set_variable_repositories',
      ],
    },
  ],
  'github-projects': [
    {
      at: 'guide.permissions[2]',
      name: 'Projects',
      tools: [
        'github_projects__add_project_draft',
        'github_projects__add_project_item',
        'github_projects__create_project_field',
        'github_projects__create_project_view',
        'github_projects__delete_project_item',
        'github_projects__get_project',
        'github_projects__get_project_field',
        'github_projects__get_project_item',
        'github_projects__list_project_fields',
        'github_projects__list_project_items',
        'github_projects__list_project_view_items',
        'github_projects__update_project_item',
      ],
    },
  ],
  'google-calendar': [
    {
      at: 'scopeUses[1]',
      name: 'https://www.googleapis.com/auth/calendar.events',
      tools: [
        'google_calendar__create_event',
        'google_calendar__delete_event',
        'google_calendar__get_event',
        'google_calendar__list_events',
        'google_calendar__respond_to_event',
        'google_calendar__search_events',
        'google_calendar__suggest_time',
        'google_calendar__update_event',
      ],
    },
  ],
  'google-drive': [
    {
      at: 'scopeUses[0]',
      name: 'https://www.googleapis.com/auth/drive',
      tools: [
        'google_drive__create_folder',
        'google_drive__list_folder',
        'google_drive__read_file',
        'google_drive__search_files',
        'google_drive__upload_file',
      ],
    },
  ],
  'meta-ads': [
    {
      at: 'guide.permissions[1]',
      name: 'ads_management',
      tools: [
        'meta_ads__activate',
        'meta_ads__add_audience_members',
        'meta_ads__create_ad',
        'meta_ads__create_ad_creative',
        'meta_ads__create_ad_set',
        'meta_ads__create_campaign',
        'meta_ads__create_custom_audience',
        'meta_ads__launch_campaign',
        'meta_ads__pause',
        'meta_ads__set_bid',
        'meta_ads__set_daily_budget',
        'meta_ads__upload_image',
        'meta_ads__upload_video',
      ],
    },
    // Meta Ads 3.0.0: the Page permission a creative needs; create_ad_creative writes.
    {
      at: 'guide.permissions[4]',
      name: 'pages_manage_ads',
      tools: ['meta_ads__create_ad_creative'],
    },
  ],
  s3: [
    {
      at: 'guide.permissions[1]',
      name: 'Object Read & Write',
      tools: ['s3__create_upload_link', 's3__delete_object', 's3__put_object'],
    },
  ],
  miro: [
    {
      at: 'scopeUses[1]',
      name: 'boards:write',
      tools: [
        'miro__board_create',
        'miro__board_role_update',
        'miro__board_share',
        'miro__board_update_metadata',
        'miro__canvas_create_from_svg',
        'miro__canvas_update_from_svg',
        'miro__comment_create',
        'miro__comment_reply',
        'miro__comment_resolve',
        'miro__create_boardcast',
        'miro__image_create',
        'miro__prototype_create',
        'miro__table_create',
        'miro__table_sync_rows',
        'miro__table_update_view',
      ],
    },
  ],
  mux: [
    {
      at: 'guide.permissions[0]',
      name: 'Mux Video',
      tools: [
        'mux__create_asset',
        'mux__create_live_stream',
        'mux__create_playback_id',
        'mux__delete_asset',
        'mux__delete_live_stream',
        'mux__delete_playback_id',
        'mux__disable_live_stream',
        'mux__enable_live_stream',
        'mux__get_asset',
        'mux__get_live_stream',
        'mux__list_assets',
        'mux__list_live_streams',
        'mux__reset_stream_key',
        'mux__update_asset',
      ],
    },
  ],
  notion: [
    {
      at: 'scopeUses[0]',
      name: 'default',
      tools: [
        'notion__create_comment',
        'notion__create_database',
        'notion__create_pages',
        'notion__delete_comment',
        'notion__delete_pages',
        'notion__duplicate_page',
        'notion__fetch',
        'notion__get_comments',
        'notion__list_spaces',
        'notion__move_pages',
        'notion__query_data_sources',
        'notion__restore_pages',
        'notion__search',
        'notion__set_discussion_resolved',
        'notion__update_comment',
        'notion__update_data_source',
        'notion__update_page',
      ],
    },
  ],
  onedrive: [
    {
      at: 'scopeUses[5]',
      name: 'Files.ReadWrite',
      tools: [
        'onedrive__create_folder',
        'onedrive__list_folder',
        'onedrive__read_file',
        'onedrive__search_files',
        'onedrive__upload_file',
      ],
    },
  ],
  outlook: [
    {
      at: 'scopeUses[5]',
      name: 'Mail.ReadWrite',
      tools: [
        'outlook__create_draft',
        'outlook__create_folder',
        'outlook__create_reply_draft',
        'outlook__get_attachment',
        'outlook__get_message',
        'outlook__list_attachments',
        'outlook__list_drafts',
        'outlook__list_folders',
        'outlook__move_message',
        'outlook__search_messages',
        'outlook__send_draft',
        'outlook__update_message',
      ],
    },
    {
      at: 'scopeUses[6]',
      name: 'Mail.Send',
      tools: ['outlook__send_draft', 'outlook__send_message'],
    },
    {
      at: 'scopeUses[7]',
      name: 'Calendars.ReadWrite',
      tools: [
        'outlook__create_event',
        'outlook__delete_event',
        'outlook__get_event',
        'outlook__list_calendars',
        'outlook__list_events',
        'outlook__respond_to_event',
        'outlook__search_events',
        'outlook__suggest_time',
        'outlook__update_event',
      ],
    },
  ],
  posthog: [
    {
      at: 'guide.permissions[0]',
      name: 'Dashboard',
      tools: ['posthog__dashboard-create', 'posthog__dashboard-get', 'posthog__dashboards-get-all'],
    },
    {
      at: 'guide.permissions[1]',
      name: 'Insight',
      tools: [
        'posthog__insight-create',
        'posthog__insight-get',
        'posthog__insight-query',
        'posthog__insights-list',
      ],
    },
    {
      at: 'guide.permissions[2]',
      name: 'Feature flag',
      tools: [
        'posthog__create-feature-flag',
        'posthog__delete-feature-flag',
        'posthog__feature-flag-disable',
        'posthog__feature-flag-enable',
        'posthog__feature-flag-get-all',
        'posthog__feature-flag-get-definition',
        'posthog__update-feature-flag',
      ],
    },
    {
      at: 'guide.permissions[4]',
      name: 'Annotation',
      tools: ['posthog__annotation-create', 'posthog__annotations-list'],
    },
  ],
  resend: [
    {
      at: 'guide.permissions[0]',
      name: 'Full access',
      tools: [
        'resend__add_contact_to_segment',
        'resend__create_broadcast',
        'resend__create_contact',
        'resend__create_domain',
        'resend__create_segment',
        'resend__delete_broadcast',
        'resend__delete_contact',
        'resend__delete_domain',
        'resend__delete_segment',
        'resend__describe_zones',
        'resend__get_broadcast',
        'resend__get_contact',
        'resend__get_domain',
        'resend__get_email',
        'resend__get_segment',
        'resend__list_broadcasts',
        'resend__list_contacts',
        'resend__list_domains',
        'resend__list_segments',
        'resend__remove_contact_from_segment',
        'resend__send_batch_emails',
        'resend__send_broadcast',
        'resend__send_email',
        'resend__update_broadcast',
        'resend__update_contact',
        'resend__update_domain',
        'resend__verify_domain',
      ],
    },
  ],
  supabase: [
    {
      at: 'guide.permissions[2]',
      name: 'Database',
      tools: [
        'supabase__execute_sql',
        'supabase__list_migrations',
        'supabase__list_tables',
        'supabase__write_sql',
      ],
    },
    {
      at: 'guide.permissions[3]',
      name: 'Migrations',
      tools: ['supabase__apply_migration'],
    },
    {
      at: 'guide.permissions[7]',
      name: 'Auth config',
      tools: [
        'supabase__create_sso_provider',
        'supabase__create_third_party_auth',
        'supabase__delete_sso_provider',
        'supabase__delete_third_party_auth',
        'supabase__update_auth_config',
        'supabase__update_sso_provider',
      ],
    },
    {
      at: 'guide.permissions[9]',
      name: 'Edge Functions',
      tools: [
        'supabase__create_deploy_link',
        'supabase__create_function',
        'supabase__delete_function',
        'supabase__deploy_function',
        'supabase__update_function',
      ],
    },
    {
      at: 'guide.permissions[11]',
      name: 'Edge function secrets',
      tools: ['supabase__create_function_secrets', 'supabase__delete_function_secrets'],
    },
    {
      at: 'guide.permissions[14]',
      name: 'Storage config',
      tools: ['supabase__update_storage_config'],
    },
    {
      at: 'guide.permissions[16]',
      name: 'Development branches',
      tools: ['supabase__delete_branch', 'supabase__reset_branch'],
    },
  ],
  'upstash-redis': [
    {
      at: 'guide.permissions[0]',
      name: 'Read/Write',
      tools: [
        'upstash_redis__create_database',
        'upstash_redis__dbsize',
        'upstash_redis__del',
        'upstash_redis__delete_database',
        'upstash_redis__execute',
        'upstash_redis__expire',
        'upstash_redis__get',
        'upstash_redis__get_database',
        'upstash_redis__get_database_stats',
        'upstash_redis__hgetall',
        'upstash_redis__hset',
        'upstash_redis__keys',
        'upstash_redis__list_databases',
        'upstash_redis__lpush',
        'upstash_redis__lrange',
        'upstash_redis__rename_database',
        'upstash_redis__sadd',
        'upstash_redis__scan',
        'upstash_redis__set',
        'upstash_redis__smembers',
        'upstash_redis__ttl',
      ],
    },
  ],
};

function readWriteGrantsOf(plugin: ServicePlugin): Grant[] {
  const credential = plugin.credential as
    | {
        readonly guide?: { readonly permissions?: readonly Record<string, unknown>[] };
        readonly scopeUses?: readonly Record<string, unknown>[];
      }
    | undefined;
  const lists: [string, readonly Record<string, unknown>[]][] = [
    ['guide.permissions', credential?.guide?.permissions ?? []],
    ['scopeUses', credential?.scopeUses ?? []],
  ];
  return lists.flatMap(([at, grants]) =>
    grants.flatMap((grant, i) =>
      grant.access === 'read-write'
        ? [
            {
              at: `${at}[${i}]`,
              name: String(grant.name),
              tools: [...(grant.tools as readonly string[])].sort(),
            },
          ]
        : [],
    ),
  );
}

describe('the read-write grants of the shipped plugins, frozen until an action says whether it reads', () => {
  it('lists the 41 read-write permissions and scopes of the 29 plugins, with their tools', () => {
    expect(REPOSITORY_PLUGINS).toHaveLength(29);
    const found: Record<string, Grant[]> = {};
    for (const plugin of REPOSITORY_PLUGINS) {
      const grants = readWriteGrantsOf(plugin);
      if (grants.length > 0) found[plugin.id] = grants;
    }
    expect(Object.values(found).flat()).toHaveLength(41);
    expect(found).toEqual(READ_WRITE_GRANTS);
  });
});
