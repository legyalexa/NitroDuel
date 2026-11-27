import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { execFileSync } from 'child_process';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const DESKTOP_DIR = path.join(DIST_DIR, 'desktop');
const ENTRY_FILE = path.join(DIST_DIR, '.exe-entry.ts');
const EXE_PATH = path.join(DESKTOP_DIR, 'NitroDuel-1v1.exe');
const DEFLATE_PATH = path.join(DESKTOP_DIR, 'NitroDuel-1v1.exe.deflate');
const META_PATH = path.join(DESKTOP_DIR, 'NitroDuel-1v1.exe.meta.json');

const SKIP_FILES = new Set([
  'sw.js',
  'registerSW.js',
  'manifest.webmanifest',
  '.exe-entry.ts',
]);

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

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

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function findBunBinary() {
  const candidates = [
    process.env.BUN_BIN,
    'bun',
    '/usr/local/bin/bun',
    path.join(os.homedir(), '.bun', 'bin', 'bun'),
  ].filter(Boolean);

  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // Try next candidate
    }
  }
  throw new Error('Bun compiler binary not found. Install bun or set BUN_BIN.');
}

function collectDistAssets(distDir) {
  const assets = [];

  const walk = (dir, prefix) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.resolve(dir, entry.name);
      if (!fullPath.startsWith(distDir + path.sep)) continue;

      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name === 'desktop' && prefix === '') continue;
        walk(fullPath, relPath);
      } else if (entry.isFile()) {
        if (
          SKIP_FILES.has(entry.name) ||
          (entry.name.startsWith('workbox-') && entry.name.endsWith('.js'))
        ) {
          continue;
        }
        const ext = path.extname(entry.name).toLowerCase();
        const mime = MIME_MAP[ext] || 'application/octet-stream';
        const b64 = fs.readFileSync(fullPath).toString('base64');
        assets.push({ route: `/${relPath}`, mime, b64 });
      }
    }
  };

  walk(distDir, '');
  return assets;
}

function generateEntrySource(assets) {
  const assetLiteral = JSON.stringify(
    Object.fromEntries(assets.map((a) => [a.route, { mime: a.mime, b64: a.b64 }]))
  );

  return `import fs from 'fs';
import path from 'path';

interface EmbeddedAsset {
  mime: string;
  b64: string;
}

interface DesktopConfig {
  serverOrigin: string;
  wsUrl: string;
}

const EMBEDDED_ASSETS: Record<string, EmbeddedAsset> = ${assetLiteral};

function loadDesktopConfig(): DesktopConfig {
  const fallback: DesktopConfig = {
    serverOrigin: 'https://ais-pre-47hn2kxles5tddul3icyus-754415369301.europe-west1.run.app',
    wsUrl: 'wss://ais-pre-47hn2kxles5tddul3icyus-754415369301.europe-west1.run.app/ws',
  };

  try {
    const exeDir = path.dirname(process.execPath);
    const configPath = path.join(exeDir, 'nitroduel.config.json');
    if (!fs.existsSync(configPath)) return fallback;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (typeof raw?.serverOrigin === 'string') {
      const parsed = new URL(raw.serverOrigin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        const cleanOrigin = \`\${parsed.protocol}//\${parsed.host}\`;
        const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
        let cleanWsUrl = \`\${wsProto}//\${parsed.host}/ws\`;
        if (typeof raw?.wsUrl === 'string') {
          try {
            const parsedWs = new URL(raw.wsUrl);
            if (parsedWs.protocol === 'wss:' || parsedWs.protocol === 'ws:') {
              cleanWsUrl = parsedWs.toString();
            }
          } catch {
            // Keep derived wsUrl
          }
        }
        return { serverOrigin: cleanOrigin, wsUrl: cleanWsUrl };
      }
    }
  } catch {
    // Fall back to default multiplayer origin
  }
  return fallback;
}

function decodeBase64(b64: string): Uint8Array {
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

function renderHtmlWithDesktopBridge(htmlBytes: Uint8Array, config: DesktopConfig): string {
  const html = Buffer.from(htmlBytes).toString('utf8');
  const safeBridgeJson = JSON.stringify({
    isDesktop: true,
    wsUrl: config.wsUrl,
    serverOrigin: config.serverOrigin,
  })
    .replace(/</g, '\\\\u003c')
    .replace(/>/g, '\\\\u003e')
    .replace(/&/g, '\\\\u0026');

  const scriptTag = \`<script>window.__NITRODUEL_DESKTOP__=\${safeBridgeJson};</script>\`;
  if (html.includes('</head>')) {
    return html.replace('</head>', \`\${scriptTag}</head>\`);
  }
  return scriptTag + html;
}

function findStandaloneWindowHost(): { exe: string; mode: 'app' | 'fallback' } {
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\\\Program Files (x86)';
  const pf = process.env['ProgramFiles'] || 'C:\\\\Program Files';
  const localApp = process.env['LOCALAPPDATA'] || '';

  const appCandidates = [
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    localApp ? path.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : '',
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    localApp ? path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    path.join(localApp, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
  ].filter(Boolean);

  for (const candidate of appCandidates) {
    if (fs.existsSync(candidate)) {
      return { exe: candidate, mode: 'app' };
    }
  }

  for (const pathName of ['msedge.exe', 'chrome.exe']) {
    const found = Bun.which(pathName);
    if (found) {
      return { exe: found, mode: 'app' };
    }
  }

  return { exe: 'cmd.exe', mode: 'fallback' };
}

async function main() {
  const config = loadDesktopConfig();

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      try {
        const reqUrl = new URL(req.url);
        const pathname = decodeURIComponent(reqUrl.pathname);

        if (
          req.method === 'GET' &&
          (pathname === '/api/health' ||
            pathname === '/api/rooms' ||
            pathname === '/api/leaderboard' ||
            pathname.startsWith('/api/stats/'))
        ) {
          try {
            const upstream = await fetch(config.serverOrigin + pathname + reqUrl.search, {
              cache: 'no-store',
            });
            const body = await upstream.arrayBuffer();
            return new Response(body, {
              status: upstream.status,
              headers: {
                'Content-Type': upstream.headers.get('content-type') || 'application/json',
                'Cache-Control': 'no-store',
              },
            });
          } catch {
            return Response.json({ error: 'Multiplayer server unreachable' }, { status: 502 });
          }
        }

        const lookupPath = pathname === '/' ? '/index.html' : pathname;
        const asset = EMBEDDED_ASSETS[lookupPath] || EMBEDDED_ASSETS['/index.html'];
        if (!asset) {
          return new Response('Not Found', { status: 404 });
        }

        const bytes = decodeBase64(asset.b64);
        if (lookupPath === '/index.html' || !EMBEDDED_ASSETS[lookupPath]) {
          const injectedHtml = renderHtmlWithDesktopBridge(bytes, config);
          return new Response(injectedHtml, {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          });
        }

        return new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': asset.mime,
            'Cache-Control': 'public, max-age=86400',
          },
        });
      } catch {
        return new Response('Internal Error', { status: 500 });
      }
    },
  });

  const localUrl = \`http://127.0.0.1:\${server.port}/\`;
  const host = findStandaloneWindowHost();

  if (host.mode === 'app') {
    const localAppData = process.env['LOCALAPPDATA'] || path.dirname(process.execPath);
    const profileDir = path.join(localAppData, 'NitroDuel1v1', 'Profile');
    fs.mkdirSync(profileDir, { recursive: true });

    const proc = Bun.spawn(
      [
        host.exe,
        \`--app=\${localUrl}\`,
        \`--user-data-dir=\${profileDir}\`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-features=Translate',
        '--window-size=1366,820',
      ],
      {
        stdio: ['ignore', 'ignore', 'ignore'],
      }
    );

    const startedAt = Date.now();
    await proc.exited;
    const elapsed = Date.now() - startedAt;
    if (elapsed > 2500) {
      server.stop(true);
      process.exit(0);
    }
    // If browser handed off quickly to an existing window, keep serving assets
    await new Promise(() => {});
  } else {
    Bun.spawn(['cmd.exe', '/c', 'start', '', localUrl], {
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    await new Promise(() => {});
  }
}

main().catch(() => {
  process.exit(1);
});
`;
}

function buildDesktopExe() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html not found. Run vite build first.');
  }

  fs.mkdirSync(DESKTOP_DIR, { recursive: true });

  const assets = collectDistAssets(DIST_DIR);
  const entrySource = generateEntrySource(assets);
  fs.writeFileSync(ENTRY_FILE, entrySource, 'utf8');

  const bunBin = findBunBinary();
  try {
    execFileSync(
      bunBin,
      [
        'build',
        '--compile',
        '--target=bun-windows-x64',
        '--windows-hide-console',
        ENTRY_FILE,
        '--outfile',
        EXE_PATH,
      ],
      { stdio: 'inherit' }
    );
  } finally {
    if (fs.existsSync(ENTRY_FILE)) {
      fs.unlinkSync(ENTRY_FILE);
    }
  }

  const exeBuffer = fs.readFileSync(EXE_PATH);
  const crc = crc32(exeBuffer);
  const deflated = zlib.deflateRawSync(exeBuffer, { level: 6 });

  fs.writeFileSync(DEFLATE_PATH, deflated);
  fs.writeFileSync(
    META_PATH,
    JSON.stringify({
      crc,
      uncompressedSize: exeBuffer.length,
      compressedSize: deflated.length,
      method: 8,
    })
  );

  console.log(
    `Built Windows desktop executable: ${path.relative(ROOT_DIR, EXE_PATH)} (${(
      exeBuffer.length /
      (1024 * 1024)
    ).toFixed(1)} MB raw, ${(deflated.length / (1024 * 1024)).toFixed(1)} MB zip-deflated)`
  );
}

buildDesktopExe();
