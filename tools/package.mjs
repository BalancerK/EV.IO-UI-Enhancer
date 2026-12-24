// Builds the Chrome Web Store package: dist/ev-io-ui-enhancer-<version>.zip with only the files
// the extension loads at runtime (no sim sources, docs or git data).
//   node tools/package.mjs
// No dependencies: a small zip writer (deflate via zlib) — the store accepts any standard zip.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));

// Everything the manifest and the scripts load. sim/bundle.js carries the simulation (three.js,
// the weapon/map tables) built in; only the default map is fetched separately (getURL).
const FILES = [
  'manifest.json',
  'background.js',
  'content.js',
  'page-socket-hook.js',
  'offscreen.html',
  'offscreen.js',
  'netlib-client.js',
  'admin.html',
  'admin.js',
  'sim/bundle.js',
  'sim/default_map.evmap',
  // the WebGPU accelerator (built by EV.IO-Client: npm run build:extension) and the movement code it loads
  'webgpu/client.js',
  'webgpu/live-worker.js',
  'webgpu/render-worker.js',
  'webgpu/hud-worker.js',
  'sim/physics_extracted.js',
  'sim/three.core.min.js',
  'sim/three.module.min.js',
  'LICENSE',
  'NETLIB-LICENSE.txt',
  'THIRD-PARTY-LICENSES.txt',
  // only the icon sizes the manifest uses (icons/icon.png is the large source image)
  ...[...new Set([...Object.values(manifest.icons || {}), ...Object.values((manifest.action || {}).default_icon || {})])],
];

// Sanity checks before packaging.
for (const f of FILES) if (!fs.existsSync(path.join(root, f))) throw new Error('missing ' + f);
for (const f of FILES.filter((x) => x.endsWith('.js'))) {
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  if (/\beval\s*\(|new Function\s*\(/.test(src)) throw new Error(`${f}: eval/new Function is not allowed in the store`);
}
const icons = Object.values(manifest.icons || {});
for (const i of icons) if (!FILES.includes(i)) throw new Error('manifest icon not packaged: ' + i);
if ((manifest.description || '').length > 132) throw new Error('manifest description is over 132 characters');
// The simulation bundle has to be current: rebuilt after the last change to any sim source.
const bundleAt = fs.statSync(path.join(root, 'sim/bundle.js')).mtimeMs;
const stale = fs.readdirSync(path.join(root, 'sim')).filter((f) => f.endsWith('.js') && f !== 'bundle.js')
  .filter((f) => fs.statSync(path.join(root, 'sim', f)).mtimeMs > bundleAt + 1000);
if (stale.length) throw new Error('sim/bundle.js is older than ' + stale.join(', ') + ' — rebuild it first (see sim/README.md)');

// CRC-32 for the zip headers.
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

const chunks = [], central = [];
let offset = 0;
const now = new Date();
const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
for (const f of FILES) {
  const data = fs.readFileSync(path.join(root, f));
  const comp = zlib.deflateRawSync(data, { level: 9 });
  const name = Buffer.from(f.replace(/\\/g, '/'), 'utf8');
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
  local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
  chunks.push(local, name, comp);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
  cen.writeUInt16LE(dosTime, 12); cen.writeUInt16LE(dosDate, 14); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20);
  cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
  central.push(cen, name);
  offset += 30 + name.length + comp.length;
}
const cenSize = central.reduce((a, b) => a + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(FILES.length, 8); end.writeUInt16LE(FILES.length, 10);
end.writeUInt32LE(cenSize, 12); end.writeUInt32LE(offset, 16);

const out = path.join(root, 'dist', `ev-io-ui-enhancer-${manifest.version}.zip`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([...chunks, ...central, end]));
console.log(`${path.relative(root, out)}: ${FILES.length} files, ${(fs.statSync(out).size / 1048576).toFixed(2)} MB (version ${manifest.version})`);
