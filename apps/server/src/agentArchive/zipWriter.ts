// @effect-diagnostics nodeBuiltinImport:off -- deflates and checks whole archives as they stream, which needs Node's zlib.
import * as NodeStream from "node:stream";
import * as NodeZlib from "node:zlib";

export interface ZipEntry {
  readonly name: string;
  /**
   * Bytes are stored as they are, with their size in front. Chunks are written as they come, with the
   * size behind them; `compress` is off for media, which are compressed already.
   */
  readonly content:
    | Uint8Array
    | { readonly chunks: AsyncIterable<Uint8Array>; readonly compress: boolean };
}

/** More entries, or more than 4 GB, need the Zip64 format, which this writer leaves out. */
export const ZIP_MAX_ENTRIES = 0xfffe;

const LOCAL_FILE = 0x04034b50;
const DATA_DESCRIPTOR = 0x08074b50;
const CENTRAL_FILE = 0x02014b50;
const END = 0x06054b50;
const VERSION = 20;
const MADE_BY_UNIX = (3 << 8) | VERSION;
const UTF8_NAME = 0x800;
const SIZE_BEHIND = 0x8;
const STORED = 0;
const DEFLATED = 8;
const PRIVATE_FILE = 0o100600;
const CHUNK_BYTES = 256 * 1024;

/** MS-DOS time has steps of two seconds, no time zone, and begins in 1980. */
const dosTime = (at: Date) => ({
  time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
  date: (Math.max(0, at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
});

interface Written {
  readonly name: Buffer;
  readonly flags: number;
  readonly method: number;
  readonly offset: number;
  crc: number;
  compressed: number;
  size: number;
}

const deflated = async function* (
  entry: Written,
  chunks: AsyncIterable<Uint8Array>,
  level: number,
) {
  const source = NodeStream.Readable.from(
    (async function* () {
      for await (const chunk of chunks) {
        entry.crc = NodeZlib.crc32(chunk, entry.crc);
        entry.size += chunk.length;
        yield chunk;
      }
    })(),
  );
  const deflate = NodeZlib.createDeflateRaw({ level, chunkSize: CHUNK_BYTES });
  source.on("error", (cause) => deflate.destroy(cause));
  source.pipe(deflate);
  try {
    for await (const chunk of deflate) yield chunk as Buffer;
  } finally {
    source.destroy();
    deflate.destroy();
  }
};

/** One ZIP file, entry after entry. The caller keeps it under the limits above. */
export const writeZip = async function* (
  entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>,
  at: Date,
): AsyncGenerator<Uint8Array> {
  const { time, date } = dosTime(at);
  const written: Written[] = [];
  let offset = 0;
  const put = (bytes: Uint8Array) => {
    offset += bytes.length;
    return bytes;
  };

  for await (const { name, content } of entries) {
    const isBytes = content instanceof Uint8Array;
    const entry: Written = {
      name: Buffer.from(name, "utf8"),
      flags: isBytes ? UTF8_NAME : UTF8_NAME | SIZE_BEHIND,
      method: isBytes ? STORED : DEFLATED,
      offset,
      crc: isBytes ? NodeZlib.crc32(content) : 0,
      compressed: isBytes ? content.length : 0,
      size: isBytes ? content.length : 0,
    };
    written.push(entry);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(LOCAL_FILE, 0);
    head.writeUInt16LE(VERSION, 4);
    head.writeUInt16LE(entry.flags, 6);
    head.writeUInt16LE(entry.method, 8);
    head.writeUInt16LE(time, 10);
    head.writeUInt16LE(date, 12);
    head.writeUInt32LE(entry.crc, 14);
    head.writeUInt32LE(entry.compressed, 18);
    head.writeUInt32LE(entry.size, 22);
    head.writeUInt16LE(entry.name.length, 26);
    yield put(Buffer.concat([head, entry.name]));
    if (isBytes) {
      yield put(content);
      continue;
    }
    for await (const chunk of deflated(entry, content.chunks, content.compress ? 6 : 0)) {
      entry.compressed += chunk.length;
      yield put(chunk);
    }
    const sizes = Buffer.alloc(16);
    sizes.writeUInt32LE(DATA_DESCRIPTOR, 0);
    sizes.writeUInt32LE(entry.crc, 4);
    sizes.writeUInt32LE(entry.compressed, 8);
    sizes.writeUInt32LE(entry.size, 12);
    yield put(sizes);
  }

  const directoryAt = offset;
  for (const entry of written) {
    const head = Buffer.alloc(46);
    head.writeUInt32LE(CENTRAL_FILE, 0);
    head.writeUInt16LE(MADE_BY_UNIX, 4);
    head.writeUInt16LE(VERSION, 6);
    head.writeUInt16LE(entry.flags, 8);
    head.writeUInt16LE(entry.method, 10);
    head.writeUInt16LE(time, 12);
    head.writeUInt16LE(date, 14);
    head.writeUInt32LE(entry.crc, 16);
    head.writeUInt32LE(entry.compressed, 20);
    head.writeUInt32LE(entry.size, 24);
    head.writeUInt16LE(entry.name.length, 28);
    head.writeUInt32LE(PRIVATE_FILE * 0x10000, 38);
    head.writeUInt32LE(entry.offset, 42);
    yield put(Buffer.concat([head, entry.name]));
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(written.length, 8);
  end.writeUInt16LE(written.length, 10);
  end.writeUInt32LE(offset - directoryAt, 12);
  end.writeUInt32LE(directoryAt, 16);
  yield end;
};
