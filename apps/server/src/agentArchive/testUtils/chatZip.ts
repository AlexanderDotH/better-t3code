import * as NodeZlib from "node:zlib";

export interface ZipEntry {
  readonly name: string;
  readonly contents: string | Uint8Array;
  readonly deflate?: boolean;
  readonly mode?: number;
  readonly encrypted?: boolean;
  /** Leaves out the flag that says the name is UTF-8, as iOS does. */
  readonly unflaggedName?: boolean;
  readonly crc?: number;
}

export function chatZip(entries: ReadonlyArray<ZipEntry>) {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const contents = Buffer.from(entry.contents);
    const packed = entry.deflate ? NodeZlib.deflateRawSync(contents) : contents;
    // Password protection puts twelve bytes before the data.
    const data = entry.encrypted ? Buffer.concat([Buffer.alloc(12), packed]) : packed;
    const flags = (entry.unflaggedName ? 0 : 0x800) | (entry.encrypted ? 1 : 0);
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(flags, 2);
    shared.writeUInt16LE(entry.deflate ? 8 : 0, 4);
    shared.writeUInt32LE(entry.crc ?? NodeZlib.crc32(contents), 10);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(contents.length, 18);
    shared.writeUInt16LE(name.length, 22);
    local.push(Buffer.from("PK\u0003\u0004"), shared, name, data);
    const directory = Buffer.alloc(46);
    directory.write("PK\u0001\u0002");
    directory.writeUInt16LE(0x0314, 4);
    shared.copy(directory, 6);
    directory.writeUInt32LE(((entry.mode ?? 0o100644) << 16) >>> 0, 38);
    directory.writeUInt32LE(offset, 42);
    central.push(directory, name);
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write("PK\u0005\u0006");
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}
