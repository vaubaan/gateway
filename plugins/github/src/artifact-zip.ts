/**
 * The zip archive GitHub serves an artifact as, read in memory and bounded :
 * the names and sizes of its files, and the bytes of one of them.
 *
 * No dependency : the central directory is read by hand (APPNOTE 6.3), an
 * entry is inflated with `node:zlib` and checked against its CRC-32. A zip
 * bomb is bounded on every axis before memory is spent on it :
 *   - the archive itself, by the caller (`ARTIFACT_LIMITS.zipBytes`, the
 *     download read bounded) ;
 *   - the number of entries (`ARTIFACT_LIMITS.files`), read off the end of
 *     the central directory before any entry is ;
 *   - one entry at a time is inflated, never more than the per-file limit
 *     (`maxOutputLength`) : an entry whose declared size lies is cut there and
 *     named oversized. Nothing else is inflated, so the uncompressed bytes of
 *     one read are at most that limit.
 * An entry stored or deflated is read ; an encrypted entry, or one compressed
 * by another method, is named, not returned. A zip64 archive is read for its
 * sizes and offsets (its count of entries too) ; a multi-disk archive is not.
 *
 * Pure : no IO, no credential, no `Date`.
 */

import { crc32, inflateRawSync } from 'node:zlib';

/** Bounds an artifact is read within ; the per-file one is stated in `read_artifact`'s description. */
export const ARTIFACT_LIMITS = {
  /** The zip archive GitHub serves (32 MiB). */
  zipBytes: 32 * 1024 * 1024,
  /** Files in it, folders included. */
  files: 1000,
  /** The text of one file returned (256 KiB, once uncompressed). */
  fileTextBytes: 256 * 1024,
} as const;

/** A file of the archive, as its central directory names it. */
export interface ZipEntry {
  readonly path: string;
  /** Uncompressed size, as declared. */
  readonly size: number;
  readonly compressedSize: number;
  readonly method: number;
  readonly encrypted: boolean;
  readonly crc: number;
  readonly localOffset: number;
}

/** An archive that cannot be read as a zip, or past a bound : the reason a person can act on. */
export class ZipFormatError extends Error {
  override readonly name = 'ZipFormatError';
}

const EOCD = 0x06054b50;
const EOCD_SIZE = 22;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_LOCATOR_SIZE = 20;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const CENTRAL_SIZE = 46;
const LOCAL = 0x04034b50;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;
const ZIP64_EXTRA = 0x0001;
const FLAG_ENCRYPTED = 0x1;
const STORED = 0;
const DEFLATED = 8;

/** Little-endian reads over `bytes`, every one checked against its end. */
class Reader {
  private readonly view: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  private check(at: number, size: number): void {
    if (at < 0 || at + size > this.bytes.length) {
      throw new ZipFormatError('the archive ends before a record it announces');
    }
  }
  u16(at: number): number {
    this.check(at, 2);
    return this.view.getUint16(at, true);
  }
  u32(at: number): number {
    this.check(at, 4);
    return this.view.getUint32(at, true);
  }
  u64(at: number): number {
    this.check(at, 8);
    const value = this.view.getBigUint64(at, true);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new ZipFormatError('the archive names a size or an offset no archive here can have');
    }
    return Number(value);
  }
  slice(at: number, size: number): Uint8Array {
    this.check(at, size);
    return this.bytes.subarray(at, at + size);
  }
}

/** Where the central directory is, and how many entries it holds. */
interface Directory {
  readonly count: number;
  readonly offset: number;
  readonly size: number;
}

/** The end of the central directory : searched backwards over the archive's comment. */
function directoryOf(zip: Reader): Directory {
  const last = zip.bytes.length - EOCD_SIZE;
  let at = -1;
  for (let i = last; i >= 0 && i >= last - MAX_COMMENT; i--) {
    if (zip.u32(i) === EOCD) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ZipFormatError('the archive is not a zip (no end of central directory)');
  if (zip.u16(at + 4) !== 0 || zip.u16(at + 6) !== 0) {
    throw new ZipFormatError('the archive spans several disks');
  }
  const count = zip.u16(at + 10);
  const size = zip.u32(at + 12);
  const offset = zip.u32(at + 16);
  if (count !== U16_MAX && size !== U32_MAX && offset !== U32_MAX) return { count, offset, size };
  // Zip64 : the locator sits right before the end record, and names the zip64 end record.
  const locator = at - ZIP64_LOCATOR_SIZE;
  if (locator < 0 || zip.u32(locator) !== ZIP64_LOCATOR) {
    throw new ZipFormatError('the archive announces zip64 records it does not hold');
  }
  const record = zip.u64(locator + 8);
  if (zip.u32(record) !== ZIP64_EOCD) {
    throw new ZipFormatError('the archive announces zip64 records it does not hold');
  }
  return { count: zip.u64(record + 32), size: zip.u64(record + 40), offset: zip.u64(record + 48) };
}

/** The sizes and offset a zip64 extra field carries, for the ones the header left at their maximum. */
function zip64Values(
  zip: Reader,
  extra: number,
  extraLength: number,
  wanted: { size: boolean; compressed: boolean; offset: boolean },
): { size?: number; compressed?: number; offset?: number } {
  let at = extra;
  const end = extra + extraLength;
  while (at + 4 <= end) {
    const id = zip.u16(at);
    const length = zip.u16(at + 2);
    if (id === ZIP64_EXTRA) {
      let field = at + 4;
      const out: { size?: number; compressed?: number; offset?: number } = {};
      if (wanted.size) {
        out.size = zip.u64(field);
        field += 8;
      }
      if (wanted.compressed) {
        out.compressed = zip.u64(field);
        field += 8;
      }
      if (wanted.offset) out.offset = zip.u64(field);
      return out;
    }
    at += 4 + length;
  }
  throw new ZipFormatError('an entry announces a zip64 size it does not carry');
}

const NAMES = new TextDecoder('utf-8');

/**
 * Every entry of the archive, folders left out, in the order of its central
 * directory. Refused past `maxEntries` entries, before any is read.
 */
export function zipEntries(bytes: Uint8Array, maxEntries: number): ZipEntry[] {
  const zip = new Reader(bytes);
  const directory = directoryOf(zip);
  if (directory.count > maxEntries) {
    throw new ZipFormatError(
      `the archive holds ${directory.count} entries, more than the ${maxEntries} read here`,
    );
  }
  const out: ZipEntry[] = [];
  let at = directory.offset;
  for (let n = 0; n < directory.count; n++) {
    if (zip.u32(at) !== CENTRAL) throw new ZipFormatError('the central directory is damaged');
    const flags = zip.u16(at + 8);
    const method = zip.u16(at + 10);
    const crc = zip.u32(at + 16);
    let compressedSize = zip.u32(at + 20);
    let size = zip.u32(at + 24);
    const nameLength = zip.u16(at + 28);
    const extraLength = zip.u16(at + 30);
    const commentLength = zip.u16(at + 32);
    let localOffset = zip.u32(at + 42);
    const path = NAMES.decode(zip.slice(at + CENTRAL_SIZE, nameLength));
    const wanted = {
      size: size === U32_MAX,
      compressed: compressedSize === U32_MAX,
      offset: localOffset === U32_MAX,
    };
    if (wanted.size || wanted.compressed || wanted.offset) {
      const big = zip64Values(zip, at + CENTRAL_SIZE + nameLength, extraLength, wanted);
      size = big.size ?? size;
      compressedSize = big.compressed ?? compressedSize;
      localOffset = big.offset ?? localOffset;
    }
    at += CENTRAL_SIZE + nameLength + extraLength + commentLength;
    if (path.endsWith('/')) continue;
    out.push({
      path,
      size,
      compressedSize,
      method,
      encrypted: (flags & FLAG_ENCRYPTED) !== 0,
      crc,
      localOffset,
    });
  }
  return out;
}

/** One entry's bytes, or why they are not returned. */
export type EntryContent =
  { readonly bytes: Uint8Array } | { readonly withheld: 'oversized' | 'encrypted' | 'compression' };

/** Node's error for an inflate past `maxOutputLength`. */
const TOO_LARGE = 'ERR_BUFFER_TOO_LARGE';

/**
 * The uncompressed bytes of `entry`, at most `maxBytes` of them : an entry
 * declared or found larger is `oversized`, never inflated past the bound. The
 * bytes are checked against the entry's size and CRC-32.
 */
export function entryContent(bytes: Uint8Array, entry: ZipEntry, maxBytes: number): EntryContent {
  if (entry.encrypted) return { withheld: 'encrypted' };
  if (entry.method !== STORED && entry.method !== DEFLATED) return { withheld: 'compression' };
  if (entry.size > maxBytes) return { withheld: 'oversized' };
  const zip = new Reader(bytes);
  const local = entry.localOffset;
  if (zip.u32(local) !== LOCAL) throw new ZipFormatError(`the entry '${entry.path}' is damaged`);
  const start = local + LOCAL_SIZE + zip.u16(local + 26) + zip.u16(local + 28);
  const data = zip.slice(start, entry.compressedSize);
  let out: Uint8Array;
  if (entry.method === STORED) {
    out = data;
  } else {
    try {
      out = inflateRawSync(data, { maxOutputLength: maxBytes });
    } catch (e: unknown) {
      if (e instanceof RangeError && 'code' in e && e.code === TOO_LARGE) {
        return { withheld: 'oversized' };
      }
      throw new ZipFormatError(`the entry '${entry.path}' does not inflate`);
    }
  }
  if (out.length !== entry.size || crc32(out) !== entry.crc) {
    throw new ZipFormatError(`the entry '${entry.path}' does not match its size or checksum`);
  }
  return { bytes: out };
}

const TEXT = new TextDecoder('utf-8', { fatal: true });

/** The text of `bytes` when they are UTF-8 without a NUL, `null` when they are binary. */
export function textOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return TEXT.decode(bytes);
  } catch {
    // expected: not UTF-8, so binary — named, not returned
    return null;
  }
}
