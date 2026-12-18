/**
 * The one reader of a `mux` call, shared by `classify` and `execute`.
 *
 * Spec     : docs/spec/mux.md §3.3, §6, §7.
 * Handbook : docs/handbook/services/mux.md.
 *
 * `readCall` turns `(tool, args, resources)` into the environment, the slices
 * the call touches and the request it sends ; `classify` keeps the slices,
 * `execute` the request, so what is executed is what was classified. Fields
 * follow Mux's OpenAPI schema (`https://www.mux.com/api-spec.json`, read
 * 2026-12-01).
 */

import {
  ANY_IDENT,
  declaredArgumentsOf,
  pathIdent,
  ROOT_UNKNOWN,
  rootResourceOf,
  undeclaredArgumentDenial,
  type Resource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';
import { muxResourceTypes } from './resource-types.ts';
import { muxTools } from './tools.ts';

/** A request to Mux, relative to `https://api.mux.com`. */
export interface MuxRequest {
  readonly method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  readonly path: string;
  /** Query parameters ; an array value is sent as repeated `name[]=` pairs. */
  readonly query?: Readonly<Record<string, string | number | readonly string[] | undefined>>;
  readonly body?: Readonly<Record<string, unknown>>;
}

export interface MuxCall {
  readonly environment: string;
  readonly slices: readonly Slice[];
  readonly request: MuxRequest;
}

export type Denied = { readonly denied: string };

/** The playback policies a tool may ask for ; `drm` needs a DRM configuration and is out of scope. */
const POLICIES = ['public', 'signed'] as const;
type Policy = (typeof POLICIES)[number];

const VIDEO_QUALITIES = ['basic', 'plus', 'premium'] as const;
const LATENCY_MODES = ['low', 'reduced', 'standard'] as const;
const LIVE_STATUSES = ['active', 'idle', 'disabled'] as const;
const MEASUREMENTS = ['95th', 'median', 'avg', 'count', 'sum'] as const;

/** The metrics of `GET /data/v1/metrics/{METRIC_ID}/overall` (Mux OpenAPI, 2026-12-01). */
export const METRICS = [
  'aggregate_startup_time',
  'downscale_percentage',
  'exits_before_video_start',
  'live_stream_latency',
  'max_downscale_percentage',
  'max_request_latency',
  'max_upscale_percentage',
  'page_load_time',
  'playback_failure_percentage',
  'playback_success_score',
  'player_startup_time',
  'playing_time',
  'rebuffer_count',
  'rebuffer_duration',
  'rebuffer_frequency',
  'rebuffer_percentage',
  'request_latency',
  'request_throughput',
  'rebuffer_score',
  'seek_latency',
  'startup_time_score',
  'unique_viewers',
  'upscale_percentage',
  'video_quality_score',
  'video_startup_time',
  'viewer_experience_score',
  'views',
  'weighted_average_bitrate',
  'video_startup_failure_percentage',
] as const;

/** A duration Mux reads as a timeframe : `24:hours`, `7:days`. */
const TIMEFRAME = /^[1-9][0-9]{0,3}:(?:minutes|hours|days)$/;

// ─────────────────────────────────────────────────────────────────────────────
// The environment
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The environment a call runs on: the account's root, the environment its token works in
 * (`resource-types.ts`). A call runs on it without naming it; `args.environment`, when given,
 * must be it. A refusal names and counts no environment.
 */
export function resolveEnvironment(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): { readonly ref: string } | Denied {
  // The account's root: its one environment (the SDK's rootResourceOf, none when two).
  const root = rootResourceOf(
    resources.filter((r) => r.service === SERVICE_ID),
    muxResourceTypes,
  );
  if (args.environment !== undefined) {
    const ref = pathIdent(args.environment);
    if (ref === null) return { denied: 'environment: malformed Mux environment id' };
    return root?.ref === ref
      ? { ref }
      : {
          denied: `environment: '${ref}' is not the environment of this account; leave environment out, the call runs on the account's own`,
        };
  }
  return root === undefined ? { denied: ROOT_UNKNOWN } : { ref: root.ref };
}

// ─────────────────────────────────────────────────────────────────────────────
// Arguments
// ─────────────────────────────────────────────────────────────────────────────

class Refused extends Error {}

function refuse(message: string): never {
  throw new Refused(message);
}

/** A Mux id (asset, playback id, upload, live stream) : one path-safe segment. */
function requiredId(args: Readonly<Record<string, unknown>>, name: string): string {
  return pathIdent(args[name]) ?? refuse(`${name}: expected a Mux id (letters, digits, - and _)`);
}

function optionalText(
  args: Readonly<Record<string, unknown>>,
  name: string,
  max: number,
): string | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > max) {
    refuse(`${name}: expected a string of at most ${max} characters`);
  }
  return value;
}

function optionalOneOf<T extends string>(
  args: Readonly<Record<string, unknown>>,
  name: string,
  values: readonly T[],
): T | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    refuse(`${name}: expected one of ${values.join(', ')}`);
  }
  return value as T;
}

function requiredOneOf<T extends string>(
  args: Readonly<Record<string, unknown>>,
  name: string,
  values: readonly T[],
): T {
  return (
    optionalOneOf(args, name, values) ?? refuse(`${name}: expected one of ${values.join(', ')}`)
  );
}

function optionalInteger(
  args: Readonly<Record<string, unknown>>,
  name: string,
  min: number,
  max: number,
): number | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    refuse(`${name}: expected an integer from ${min} to ${max}`);
  }
  return value;
}

/** An `https` URL Mux will download : any other scheme is refused. */
function importUrl(args: Readonly<Record<string, unknown>>): string {
  const value = args.url;
  if (typeof value !== 'string' || value.length > 2048) refuse('url: expected an https URL');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return refuse('url: expected an https URL');
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    refuse('url: expected an https URL without credentials');
  }
  return value;
}

function page(args: Readonly<Record<string, unknown>>): { limit?: number; page?: number } {
  return {
    limit: optionalInteger(args, 'limit', 1, 100),
    page: optionalInteger(args, 'page', 1, 100_000),
  };
}

function defined(fields: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

// ─────────────────────────────────────────────────────────────────────────────
// Slices
// ─────────────────────────────────────────────────────────────────────────────

function ident(value: string): SliceSegment {
  return { kind: 'ident', value };
}

function slice(
  environment: string,
  entity: string | null,
  id: SliceSegment | null,
  action: 'R' | 'W',
  leaf?: string,
): Slice {
  const path: SliceSegment[] = [{ kind: 'name', value: 'environment' }, ident(environment)];
  if (entity !== null) path.push({ kind: 'name', value: entity });
  if (id !== null) path.push(id);
  if (leaf !== undefined) path.push({ kind: 'name', value: leaf });
  return { service: SERVICE_ID, path, action };
}

/** The playback slice of one asset or live stream (`ANY_IDENT` for one being created). */
function playbackSlice(environment: string, owner: SliceSegment, policy: Policy): Slice {
  return slice(environment, 'playback', owner, 'W', policy === 'public' ? 'public' : undefined);
}

// ─────────────────────────────────────────────────────────────────────────────
// The reader
// ─────────────────────────────────────────────────────────────────────────────

const DECLARED = declaredArgumentsOf(muxTools);

export function readCall(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): MuxCall | Denied {
  if (!DECLARED.has(tool)) return { denied: `unknown tool '${tool}'` };
  const undeclared = undeclaredArgumentDenial(DECLARED, tool, args);
  if (undeclared !== null) return { denied: undeclared };
  const environment = resolveEnvironment(args, resources);
  if ('denied' in environment) return environment;
  try {
    return { environment: environment.ref, ...readTool(tool, args, environment.ref) };
  } catch (error) {
    if (error instanceof Refused) return { denied: error.message };
    throw error;
  }
}

function readTool(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  e: string,
): { readonly slices: readonly Slice[]; readonly request: MuxRequest } {
  switch (tool) {
    case TOOL.listAssets:
      return {
        slices: [slice(e, 'asset', ANY_IDENT, 'R')],
        request: { method: 'GET', path: '/video/v1/assets', query: page(args) },
      };
    case TOOL.getAsset: {
      const id = requiredId(args, 'asset_id');
      return {
        slices: [slice(e, 'asset', ident(id), 'R')],
        request: { method: 'GET', path: `/video/v1/assets/${id}` },
      };
    }
    case TOOL.createAsset: {
      // No playback policy : an imported video is playable by nobody until a
      // playback id is added, under its own permission.
      const title = optionalText(args, 'title', 512);
      return {
        slices: [slice(e, 'asset', ANY_IDENT, 'W')],
        request: {
          method: 'POST',
          path: '/video/v1/assets',
          body: defined({
            inputs: [{ url: importUrl(args) }],
            video_quality: optionalOneOf(args, 'video_quality', VIDEO_QUALITIES),
            passthrough: optionalText(args, 'passthrough', 255),
            meta: title === undefined ? undefined : { title },
          }),
        },
      };
    }
    case TOOL.updateAsset: {
      const id = requiredId(args, 'asset_id');
      const title = optionalText(args, 'title', 512);
      const passthrough = optionalText(args, 'passthrough', 255);
      if (title === undefined && passthrough === undefined) {
        refuse('title or passthrough: nothing to change');
      }
      return {
        slices: [slice(e, 'asset', ident(id), 'W')],
        request: {
          method: 'PATCH',
          path: `/video/v1/assets/${id}`,
          body: defined({ passthrough, meta: title === undefined ? undefined : { title } }),
        },
      };
    }
    case TOOL.deleteAsset: {
      const id = requiredId(args, 'asset_id');
      return {
        slices: [slice(e, 'asset', ident(id), 'W', 'delete')],
        request: { method: 'DELETE', path: `/video/v1/assets/${id}` },
      };
    }
    case TOOL.createPlaybackId: {
      const id = requiredId(args, 'asset_id');
      const policy = requiredOneOf(args, 'policy', POLICIES);
      return {
        slices: [playbackSlice(e, ident(id), policy)],
        request: { method: 'POST', path: `/video/v1/assets/${id}/playback-ids`, body: { policy } },
      };
    }
    case TOOL.deletePlaybackId: {
      const id = requiredId(args, 'asset_id');
      const playback = requiredId(args, 'playback_id');
      return {
        slices: [slice(e, 'playback', ident(id), 'W')],
        request: { method: 'DELETE', path: `/video/v1/assets/${id}/playback-ids/${playback}` },
      };
    }
    case TOOL.createDirectUpload: {
      const title = optionalText(args, 'title', 512);
      return {
        slices: [slice(e, 'upload', ANY_IDENT, 'W')],
        request: {
          method: 'POST',
          path: '/video/v1/uploads',
          body: {
            cors_origin: optionalText(args, 'cors_origin', 255) ?? '*',
            new_asset_settings: defined({ meta: title === undefined ? undefined : { title } }),
          },
        },
      };
    }
    case TOOL.getDirectUpload: {
      const id = requiredId(args, 'upload_id');
      return {
        slices: [slice(e, 'upload', ident(id), 'R')],
        request: { method: 'GET', path: `/video/v1/uploads/${id}` },
      };
    }
    case TOOL.listLiveStreams:
      return {
        slices: [slice(e, 'live-stream', ANY_IDENT, 'R')],
        request: {
          method: 'GET',
          path: '/video/v1/live-streams',
          query: { ...page(args), status: optionalOneOf(args, 'status', LIVE_STATUSES) },
        },
      };
    case TOOL.getLiveStream: {
      const id = requiredId(args, 'live_stream_id');
      return {
        slices: [slice(e, 'live-stream', ident(id), 'R')],
        request: { method: 'GET', path: `/video/v1/live-streams/${id}` },
      };
    }
    case TOOL.createLiveStream: {
      const policy = optionalOneOf(args, 'playback_policy', POLICIES);
      return {
        slices: [
          slice(e, 'live-stream', ANY_IDENT, 'W'),
          ...(policy === undefined ? [] : [playbackSlice(e, ANY_IDENT, policy)]),
        ],
        request: {
          method: 'POST',
          path: '/video/v1/live-streams',
          body: defined({
            playback_policies: policy === undefined ? undefined : [policy],
            latency_mode: optionalOneOf(args, 'latency_mode', LATENCY_MODES),
            passthrough: optionalText(args, 'passthrough', 255),
            // Recordings get no playback id : publishing them is its own call.
            new_asset_settings: {},
          }),
        },
      };
    }
    case TOOL.enableLiveStream:
    case TOOL.disableLiveStream: {
      const id = requiredId(args, 'live_stream_id');
      const verb = tool === TOOL.enableLiveStream ? 'enable' : 'disable';
      return {
        slices: [slice(e, 'live-stream', ident(id), 'W')],
        request: { method: 'PUT', path: `/video/v1/live-streams/${id}/${verb}` },
      };
    }
    case TOOL.resetStreamKey: {
      const id = requiredId(args, 'live_stream_id');
      return {
        slices: [slice(e, 'live-stream', ident(id), 'W')],
        request: { method: 'POST', path: `/video/v1/live-streams/${id}/reset-stream-key` },
      };
    }
    case TOOL.deleteLiveStream: {
      const id = requiredId(args, 'live_stream_id');
      return {
        slices: [slice(e, 'live-stream', ident(id), 'W', 'delete')],
        request: { method: 'DELETE', path: `/video/v1/live-streams/${id}` },
      };
    }
    case TOOL.getMetric: {
      const metric = requiredOneOf(args, 'metric', METRICS);
      const timeframe = args.timeframe;
      if (
        timeframe !== undefined &&
        (typeof timeframe !== 'string' || !TIMEFRAME.test(timeframe))
      ) {
        refuse('timeframe: expected a duration such as 24:hours or 7:days');
      }
      return {
        slices: [slice(e, 'metrics', null, 'R')],
        request: {
          method: 'GET',
          path: `/data/v1/metrics/${metric}/overall`,
          query: {
            timeframe: timeframe === undefined ? undefined : [timeframe],
            measurement: optionalOneOf(args, 'measurement', MEASUREMENTS),
          },
        },
      };
    }
    default:
      return refuse(`unknown tool '${tool}'`);
  }
}
