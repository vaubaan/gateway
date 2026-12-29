/**
 * The one reader of an `s3` call, shared by `parts` and `execute`: the bucket, the object key
 * and every other argument, each in its grammar, refused never escaped (ADR
 * plugin-identifiers-one-grammar-for-classify-and-execute).
 *
 * Spec : docs/spec/gateway-risk-model.md §7 ("a wrong split is a security hole").
 *
 * Pure : no IO, no credential, no `Date`. The bucket must be one of the resources given;
 * `execute` reads the call with the same function, so it runs on the bucket it was placed on.
 */

import {
  declaredArgumentsOf,
  undeclaredArgumentDenial,
  unknownResource,
  UPLOAD_MAX_BYTES,
  type Denial,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';
import { BUCKET_TYPE } from './resource-types.ts';
import { s3Tools } from './tools.ts';

/** S3's bucket name: 3 to 63 of `a-z 0-9 . -`, starting and ending with a letter or digit. */
const BUCKET_NAME = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

/**
 * An object key: the S3 documentation's safe characters (`0-9 a-z A-Z ! - _ . * ' ( )`) and
 * `/`, 1 to 1024 of them; no `.` or `..` segment, no empty segment, no leading `/`.
 */
const KEY_CHARS = /^[A-Za-z0-9!_.*'()/-]{1,1024}$/;

/** An opaque continuation token, as S3 hands it back. */
const CONTINUATION = /^[A-Za-z0-9+/=_.-]{1,1024}$/;

/** A media type's name and its parameters, read part by part (`mediaType`). */
const MEDIA_NAME = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,126}$/;
const MEDIA_PARAMETER = /^ ?[A-Za-z0-9_-]{1,64}=[A-Za-z0-9_.-]{1,64}$/;

/** `type/subtype`, optional `; name=value` parameters; split, so no pattern repeats a group. */
function mediaType(value: string): boolean {
  if (value.length > 512) return false;
  const [name = '', ...parameters] = value.split(';');
  const halves = name.split('/');
  return (
    halves.length === 2 &&
    halves.every((half) => MEDIA_NAME.test(half)) &&
    parameters.every((parameter) => MEDIA_PARAMETER.test(parameter))
  );
}

/** The characters of standard base64, `=` padding at the end only. */
const BASE64_CHARS = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * Standard base64, padded, no line breaks: a length of four, its alphabet, at most two `=` at
 * the end. A linear check: the grouped pattern this replaces overflowed V8's stack past about
 * 4 MiB of text (2026-12-29).
 */
export function isStandardBase64(value: string): boolean {
  if (value.length % 4 !== 0 || !BASE64_CHARS.test(value)) return false;
  const pad = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return value.indexOf('=') === -1 || value.indexOf('=') === value.length - pad;
}

/** The largest file an upload link takes: 5 GiB, one S3 `PUT` (`UPLOAD_MAX_BYTES`). */
export const UPLOAD_MAX_SIZE = UPLOAD_MAX_BYTES;

/** A read link's lifetime: one hour unless named, seven days at most (SigV4's own bound). */
export const LINK_TTL_DEFAULT = 3600;
export const LINK_TTL_MAX = 604_800;

/** The most keys one `list_objects` page gives (S3's own maximum). */
export const LIST_MAX_KEYS = 1000;

export const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

/** A bucket name in S3's grammar, or `null`. Not an address: no `..`, no IP form. */
export function bucketName(value: unknown): string | null {
  if (typeof value !== 'string' || !BUCKET_NAME.test(value)) return null;
  if (value.includes('..') || /^\d+\.\d+\.\d+\.\d+$/.test(value)) return null;
  return value;
}

/** An object key in the grammar above, or `null`; `prefix` allows a trailing `/`. */
export function objectKey(value: unknown, prefix = false): string | null {
  if (typeof value !== 'string' || !KEY_CHARS.test(value)) return null;
  const segments = value.split('/');
  if (prefix && segments.length > 1 && segments.at(-1) === '') segments.pop();
  return segments.every((s) => s !== '' && s !== '.' && s !== '..') ? value : null;
}

/** The common shape of a read call. */
interface CallBase {
  readonly bucket: string;
}

export type S3Call =
  | (CallBase & {
      readonly tool: typeof TOOL.listObjects;
      readonly prefix: string | null;
      readonly maxKeys: number;
      readonly continuation: string | null;
    })
  | (CallBase & {
      readonly tool: typeof TOOL.putObject;
      readonly key: string;
      readonly bytes: string;
      readonly contentType: string;
    })
  | (CallBase & {
      readonly tool: typeof TOOL.presignGet;
      readonly key: string;
      readonly expiresIn: number;
    })
  | (CallBase & { readonly tool: typeof TOOL.deleteObject; readonly key: string })
  | (CallBase & {
      readonly tool: typeof TOOL.createUploadLink;
      readonly key: string;
      readonly size: number;
      readonly contentType: string;
    });

const DECLARED = declaredArgumentsOf(s3Tools);

export const BUCKET_MISSING = 'bucket: argument missing; name one with bucket.';
export const MALFORMED_KEY =
  "key: missing or malformed (letters, digits, ! - _ . * ' ( ) and /, no '.' or '..' segment)";

/**
 * Read a call: the bucket among `resources`, every argument in its grammar. Anything else is
 * a `Denial` naming no resource of the account (a refusal of `parts` sees them all).
 */
export function readS3Call(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): S3Call | Denial {
  if (!DECLARED.has(tool)) return { denied: `unknown tool '${tool}'` };
  const undeclared = undeclaredArgumentDenial(DECLARED, tool, args);
  if (undeclared !== null) return { denied: undeclared };
  if (args.bucket === undefined) return { denied: BUCKET_MISSING };
  const bucket = bucketName(args.bucket);
  if (bucket === null) return { denied: 'bucket: malformed name' };
  const held = resources.some(
    (r) => r.service === SERVICE_ID && r.type === BUCKET_TYPE && r.ref === bucket,
  );
  if (!held) return unknownResource(BUCKET_TYPE, bucket);

  if (tool === TOOL.listObjects) {
    const prefix = args.prefix === undefined ? null : objectKey(args.prefix, true);
    if (args.prefix !== undefined && prefix === null) return { denied: 'prefix: malformed' };
    const maxKeys = args.max_keys ?? 100;
    if (
      !Number.isInteger(maxKeys) ||
      (maxKeys as number) < 1 ||
      (maxKeys as number) > LIST_MAX_KEYS
    ) {
      return { denied: `max_keys: an integer from 1 to ${LIST_MAX_KEYS}` };
    }
    const token = args.continuation_token;
    if (token !== undefined && (typeof token !== 'string' || !CONTINUATION.test(token))) {
      return { denied: 'continuation_token: malformed' };
    }
    return {
      tool,
      bucket,
      prefix,
      maxKeys: maxKeys as number,
      continuation: token === undefined ? null : token,
    };
  }

  const key = objectKey(args.key);
  if (key === null) return { denied: MALFORMED_KEY };
  switch (tool) {
    case TOOL.putObject: {
      const bytes = args.content_base64;
      if (typeof bytes !== 'string' || !isStandardBase64(bytes)) {
        return { denied: 'content_base64: expected standard base64, padded, no line breaks' };
      }
      const contentType = args.content_type ?? DEFAULT_CONTENT_TYPE;
      if (typeof contentType !== 'string' || !mediaType(contentType)) {
        return { denied: 'content_type: expected a media type (image/png)' };
      }
      return { tool, bucket, key, bytes, contentType };
    }
    case TOOL.presignGet: {
      const expiresIn = args.expires_in ?? LINK_TTL_DEFAULT;
      if (
        !Number.isInteger(expiresIn) ||
        (expiresIn as number) < 1 ||
        (expiresIn as number) > LINK_TTL_MAX
      ) {
        return {
          denied: `expires_in: an integer of seconds from 1 to ${LINK_TTL_MAX} (seven days)`,
        };
      }
      return { tool, bucket, key, expiresIn: expiresIn as number };
    }
    case TOOL.deleteObject:
      return { tool, bucket, key };
    case TOOL.createUploadLink: {
      const size = args.size;
      if (
        !Number.isSafeInteger(size) ||
        (size as number) < 1 ||
        (size as number) > UPLOAD_MAX_SIZE
      ) {
        return {
          denied: `size: the file's bytes, an integer from 1 to ${UPLOAD_MAX_SIZE} (5 GiB)`,
        };
      }
      const contentType = args.content_type ?? DEFAULT_CONTENT_TYPE;
      if (typeof contentType !== 'string' || !mediaType(contentType)) {
        return { denied: 'content_type: expected a media type (video/mp4)' };
      }
      return { tool, bucket, key, size: size as number, contentType };
    }
    default:
      return { denied: `unknown tool '${tool}'` };
  }
}
