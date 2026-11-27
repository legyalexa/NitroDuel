import { spawn } from 'child_process';
import type { Response } from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

export const DESKTOP_ZIP_FILENAME = 'NitroDuel-1v1-Windows.zip';
export const DESKTOP_ZIP_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MiB per HTTP chunk (well under 32 MiB proxy limit)

interface DesktopExeMeta {
  crc: number;
  uncompressedSize: number;
  compressedSize: number;
  method: number;
}

interface StreamableZipEntry {
  name: string;
  crc: number;
  uncompressedSize: number;
  compressedSize: number;
  method: number;
  data?: Buffer;
  streamFilePath?: string;
}

interface ZipLayout {
  prefixBuf: Buffer;
  deflatePath: string;
  deflateSize: number;
  suffixBuf: Buffer;
  totalBytes: number;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function resolveSafeAppOrigin(
  forwardedHost: string | undefined,
  hostHeader: string | undefined,
  forwardedProto: string | undefined,
  isSecure: boolean,
  appUrlEnv: string | undefined,
  fallbackPort: number
): string {
  const safeHostPattern = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;

  if (appUrlEnv && appUrlEnv.trim() && appUrlEnv !== 'MY_APP_URL') {
    try {
      const parsed = new URL(appUrlEnv.trim());
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        safeHostPattern.test(parsed.host)
      ) {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // Fall through to forwarded / request host
    }
  }

  const firstProto = forwardedProto?.split(',')[0]?.trim().toLowerCase();
  const proto = isSecure || firstProto === 'https' ? 'https' : 'http';

  const firstForwardedHost = forwardedHost?.split(',')[0]?.trim();
  if (firstForwardedHost && safeHostPattern.test(firstForwardedHost)) {
    const resolvedProto = firstForwardedHost.endsWith('.run.app') ? 'https' : proto;
    return `${resolvedProto}://${firstForwardedHost}`;
  }

  if (hostHeader && safeHostPattern.test(hostHeader.trim())) {
    return `${proto}://${hostHeader.trim()}`;
  }

  return `http://localhost:${fallbackPort}`;
}

export function getDesktopExeArtifacts(distDir: string): {
  deflatePath: string;
  meta: DesktopExeMeta;
} {
  const resolvedDist = path.resolve(distDir);
  const desktopDir = path.resolve(resolvedDist, 'desktop');
  const deflatePath = path.resolve(desktopDir, 'NitroDuel-1v1.exe.deflate');
  const metaPath = path.resolve(desktopDir, 'NitroDuel-1v1.exe.meta.json');

  if (!fs.existsSync(deflatePath) || !fs.existsSync(metaPath)) {
    throw new Error('Compiled NitroDuel-1v1.exe bundle not found. Run npm run build first.');
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as DesktopExeMeta;
  const stat = fs.statSync(deflatePath);
  if (
    !Number.isFinite(meta.crc) ||
    !Number.isFinite(meta.uncompressedSize) ||
    stat.size !== meta.compressedSize
  ) {
    throw new Error('Desktop executable metadata mismatch.');
  }

  return { deflatePath, meta };
}

export function isDesktopExeReady(distDir: string): boolean {
  try {
    getDesktopExeArtifacts(distDir);
    return true;
  } catch {
    return false;
  }
}

let activeBuildPromise: Promise<void> | null = null;

export function ensureDesktopExeBuilt(distDir: string): Promise<void> {
  if (isDesktopExeReady(distDir)) {
    return Promise.resolve();
  }
  if (activeBuildPromise) {
    return activeBuildPromise;
  }

  activeBuildPromise = new Promise<void>((resolve, reject) => {
    const child = spawn('npm', ['run', 'build'], {
      cwd: process.cwd(),
      stdio: 'ignore',
    });
    child.on('error', (err) => {
      activeBuildPromise = null;
      reject(err);
    });
    child.on('close', (code) => {
      activeBuildPromise = null;
      if (code === 0 && isDesktopExeReady(distDir)) {
        resolve();
      } else {
        reject(new Error(`Desktop build exited with code ${code ?? 'unknown'}`));
      }
    });
  });

  return activeBuildPromise;
}

function makeBufferZipEntry(name: string, raw: Buffer): StreamableZipEntry {
  const compressed = zlib.deflateRawSync(raw);
  const useDeflate = compressed.length < raw.length;
  const payload = useDeflate ? compressed : raw;
  return {
    name,
    crc: crc32(raw),
    uncompressedSize: raw.length,
    compressedSize: payload.length,
    method: useDeflate ? 8 : 0,
    data: payload,
  };
}

function buildLocalHeader(entry: StreamableZipEntry, nameBuf: Buffer): Buffer {
  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0x0800, 6);
  localHeader.writeUInt16LE(entry.method, 8);
  localHeader.writeUInt16LE(0, 10);
  localHeader.writeUInt16LE(0x5421, 12);
  localHeader.writeUInt32LE(entry.crc >>> 0, 14);
  localHeader.writeUInt32LE(entry.compressedSize >>> 0, 18);
  localHeader.writeUInt32LE(entry.uncompressedSize >>> 0, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);
  return localHeader;
}

function buildCentralHeader(
  entry: StreamableZipEntry,
  nameBuf: Buffer,
  localOffset: number,
  isExecutable: boolean
): Buffer {
  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0x0800, 8);
  centralHeader.writeUInt16LE(entry.method, 10);
  centralHeader.writeUInt16LE(0, 12);
  centralHeader.writeUInt16LE(0x5421, 14);
  centralHeader.writeUInt32LE(entry.crc >>> 0, 16);
  centralHeader.writeUInt32LE(entry.compressedSize >>> 0, 20);
  centralHeader.writeUInt32LE(entry.uncompressedSize >>> 0, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt16LE(0, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt16LE(0, 34);
  centralHeader.writeUInt16LE(0, 36);
  const extAttrs = isExecutable ? (((0o100755 << 16) | 0x20) >>> 0) : 0x20;
  centralHeader.writeUInt32LE(extAttrs, 38);
  centralHeader.writeUInt32LE(localOffset >>> 0, 42);
  return centralHeader;
}

function buildDesktopZipLayout(appOrigin: string, distDir: string): ZipLayout {
  const parsed = new URL(appOrigin);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Invalid app origin protocol');
  }
  const cleanOrigin = `${parsed.protocol}//${parsed.host}`;
  const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  const cleanWsUrl = `${wsProto}//${parsed.host}/ws`;

  const { deflatePath, meta } = getDesktopExeArtifacts(distDir);

  const configJson = JSON.stringify(
    {
      serverOrigin: cleanOrigin,
      wsUrl: cleanWsUrl,
    },
    null,
    2
  );

  const readmeTxt = [
    'NitroDuel 1v1 - Standalone Windows Executable',
    '=============================================',
    `Multiplayer Server: ${cleanOrigin}`,
    '',
    'How to Play:',
    '1. Extract this zip folder anywhere on your Windows PC.',
    '2. Double-click "NitroDuel-1v1.exe" to launch the game directly.',
    '',
    'All compiled 3D game files are bundled inside NitroDuel-1v1.exe.',
    'Keep "nitroduel.config.json" in the same folder so custom 1v1 rooms',
    'connect directly to the live multiplayer server.',
    '',
  ].join('\r\n');

  const exeEntry: StreamableZipEntry = {
    name: 'NitroDuel-1v1-Windows/NitroDuel-1v1.exe',
    crc: meta.crc,
    uncompressedSize: meta.uncompressedSize,
    compressedSize: meta.compressedSize,
    method: meta.method,
    streamFilePath: deflatePath,
  };
  const configEntry = makeBufferZipEntry(
    'NitroDuel-1v1-Windows/nitroduel.config.json',
    Buffer.from(configJson, 'utf8')
  );
  const readmeEntry = makeBufferZipEntry(
    'NitroDuel-1v1-Windows/README.txt',
    Buffer.from(readmeTxt, 'utf8')
  );

  const entries = [exeEntry, configEntry, readmeEntry];
  const exeNameBuf = Buffer.from(exeEntry.name, 'utf8');
  const prefixBuf = Buffer.concat([buildLocalHeader(exeEntry, exeNameBuf), exeNameBuf]);

  const suffixParts: Buffer[] = [];
  const centralChunks: Buffer[] = [];

  let offset = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const centralHeader = buildCentralHeader(
      entry,
      nameBuf,
      offset,
      entry.name.endsWith('.exe')
    );
    centralChunks.push(centralHeader, nameBuf);
    if (i > 0 && entry.data) {
      suffixParts.push(buildLocalHeader(entry, nameBuf), nameBuf, entry.data);
    }
    offset += 30 + nameBuf.length + entry.compressedSize;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  suffixParts.push(centralDir, eocd);
  const suffixBuf = Buffer.concat(suffixParts);
  const totalBytes = prefixBuf.length + meta.compressedSize + suffixBuf.length;

  return {
    prefixBuf,
    deflatePath,
    deflateSize: meta.compressedSize,
    suffixBuf,
    totalBytes,
  };
}

export function getDesktopPackageManifest(appOrigin: string, distDir: string): {
  filename: string;
  totalBytes: number;
  chunkSize: number;
  chunkCount: number;
} {
  const layout = buildDesktopZipLayout(appOrigin, distDir);
  return {
    filename: DESKTOP_ZIP_FILENAME,
    totalBytes: layout.totalBytes,
    chunkSize: DESKTOP_ZIP_CHUNK_SIZE,
    chunkCount: Math.ceil(layout.totalBytes / DESKTOP_ZIP_CHUNK_SIZE),
  };
}

export async function readDesktopPackageChunk(
  appOrigin: string,
  distDir: string,
  chunkIndex: number
): Promise<Buffer> {
  const layout = buildDesktopZipLayout(appOrigin, distDir);
  const chunkCount = Math.ceil(layout.totalBytes / DESKTOP_ZIP_CHUNK_SIZE);
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= chunkCount) {
    throw new Error('Chunk index out of range');
  }

  const rangeStart = chunkIndex * DESKTOP_ZIP_CHUNK_SIZE;
  const rangeEnd = Math.min(rangeStart + DESKTOP_ZIP_CHUNK_SIZE, layout.totalBytes);
  const parts: Buffer[] = [];

  const prefixEnd = layout.prefixBuf.length;
  const deflateEnd = prefixEnd + layout.deflateSize;

  if (rangeStart < prefixEnd) {
    const sliceEnd = Math.min(rangeEnd, prefixEnd);
    parts.push(layout.prefixBuf.subarray(rangeStart, sliceEnd));
  }

  if (rangeEnd > prefixEnd && rangeStart < deflateEnd) {
    const segStart = Math.max(rangeStart, prefixEnd) - prefixEnd;
    const segEnd = Math.min(rangeEnd, deflateEnd) - prefixEnd;
    const readLen = segEnd - segStart;
    if (readLen > 0) {
      const buf = Buffer.allocUnsafe(readLen);
      const handle = await fs.promises.open(layout.deflatePath, 'r');
      try {
        let totalRead = 0;
        while (totalRead < readLen) {
          const { bytesRead } = await handle.read(
            buf,
            totalRead,
            readLen - totalRead,
            segStart + totalRead
          );
          if (bytesRead === 0) break;
          totalRead += bytesRead;
        }
        parts.push(totalRead === readLen ? buf : buf.subarray(0, totalRead));
      } finally {
        await handle.close();
      }
    }
  }

  if (rangeEnd > deflateEnd) {
    const segStart = Math.max(rangeStart, deflateEnd) - deflateEnd;
    const segEnd = rangeEnd - deflateEnd;
    parts.push(layout.suffixBuf.subarray(segStart, segEnd));
  }

  return parts.length === 1 ? parts[0] : Buffer.concat(parts);
}

function writeChunk(res: Response, chunk: Buffer): Promise<void> {
  if (res.writableEnded || res.destroyed) {
    return Promise.resolve();
  }
  const ok = res.write(chunk);
  if (ok) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      res.off('drain', onDrain);
      res.off('error', onError);
    };
    res.once('drain', onDrain);
    res.once('error', onError);
  });
}

function pipeFileSlice(res: Response, filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    stream.on('data', (chunk: string | Buffer) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      if (!res.write(buf)) {
        stream.pause();
        res.once('drain', () => {
          stream.resume();
        });
      }
    });
    stream.on('end', () => resolve());
    stream.on('error', (err) => reject(err));
    res.on('close', () => {
      stream.destroy();
    });
  });
}

export async function streamDesktopExeZip(
  appOrigin: string,
  distDir: string,
  res: Response
): Promise<void> {
  const layout = buildDesktopZipLayout(appOrigin, distDir);

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${DESKTOP_ZIP_FILENAME}"`);
  res.setHeader('Content-Length', String(layout.totalBytes));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');

  await writeChunk(res, layout.prefixBuf);
  await pipeFileSlice(res, layout.deflatePath);
  await writeChunk(res, layout.suffixBuf);
  res.end();
}
