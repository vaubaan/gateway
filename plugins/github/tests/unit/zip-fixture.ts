/**
 * Zip archives written for the artifact tests, as GitHub serves an artifact :
 * local headers, a central directory, its end record. Each file stored or
 * deflated ; a file may lie about its size (a zip bomb's trick) or carry
 * flags, to prove the reader's bounds.
 */
import { crc32, deflateRawSync } from 'node:zlib';

export interface FixtureFile {
  readonly path: string;
  readonly content: string | Uint8Array;
  /** Stored rather than deflated. */
  readonly stored?: boolean;
  /** The uncompressed size the headers declare, when it is not the real one. */
  readonly declaredSize?: number;
  /** General-purpose flags (bit 0 : encrypted). */
  readonly flags?: number;
  /** Compression method written in the headers, when not the real one. */
  readonly method?: number;
}

const bytesOf = (content: string | Uint8Array) =>
  typeof content === 'string' ? new TextEncoder().encode(content) : content;

export function zipOf(files: readonly FixtureFile[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const raw = bytesOf(file.content);
    const data = file.stored ? Buffer.from(raw) : deflateRawSync(raw);
    const name = Buffer.from(file.path, 'utf8');
    const method = file.method ?? (file.stored ? 0 : 8);
    const size = file.declaredSize ?? raw.length;
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE((file.flags ?? 0) | 0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE((file.flags ?? 0) | 0x800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}
