import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'fs';
import { join, relative, resolve } from 'path';

/**
 * Zero-dependency release packager for:
 *  - Chrome / Edge / Brave (MV3): release/ai-toolbox-chrome-edge-mv3.zip
 *  - Firefox (MV3):               release/ai-toolbox-firefox-mv3.zip
 */

const rootDir = resolve(import.meta.dirname, '..');
const distDir = join(rootDir, 'dist');
const releaseDir = join(rootDir, 'release');

if (!existsSync(distDir)) {
  console.error('[package] dist/ not found. Run `npm run build` first.');
  process.exit(1);
}

mkdirSync(releaseDir, { recursive: true });

// ── Minimal PKZIP builder (STORE + CRC32 + UTF-8 flag) ───────────────────────
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, dosDate };
}

function buildZip(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  const { time, dosDate } = dosDateTime();

  for (const { filename, data } of entries) {
    const nameBytes = Buffer.from(filename.replace(/\\/g, '/'), 'utf8');
    const dataBytes = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const checksum = crc32(dataBytes);
    const size = dataBytes.length;

    const lh = Buffer.alloc(30 + nameBytes.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(checksum, 14);
    lh.writeUInt32LE(size, 18);
    lh.writeUInt32LE(size, 22);
    lh.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(lh, 30);

    localChunks.push(lh, dataBytes);

    const ch = Buffer.alloc(46 + nameBytes.length);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(time, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(checksum, 16);
    ch.writeUInt32LE(size, 20);
    ch.writeUInt32LE(size, 24);
    ch.writeUInt16LE(nameBytes.length, 28);
    ch.writeUInt32LE(offset, 42);
    nameBytes.copy(ch, 46);

    centralChunks.push(ch);
    offset += lh.length + dataBytes.length;
  }

  const centralSize = centralChunks.reduce((sum, c) => sum + c.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

function walkFiles(dir) {
  const results = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) results.push(...walkFiles(full));
    else results.push(full);
  }
  return results;
}

const files = walkFiles(distDir);
const baseEntries = files.map((full) => ({
  filename: relative(distDir, full),
  data: readFileSync(full),
}));

function stripDevLocalhost(manifest) {
  return {
    ...manifest,
    content_scripts: (manifest.content_scripts || []).map((cs) => ({
      ...cs,
      matches: (cs.matches || []).filter((m) => !m.includes('localhost')),
    })),
  };
}

// ── 1. Chrome / Edge MV3 ZIP ─────────────────────────────────────────────────
const chromeEntries = baseEntries.map((entry) => {
  if (entry.filename.replace(/\\/g, '/') !== 'manifest.json') return entry;
  const manifest = stripDevLocalhost(JSON.parse(entry.data.toString('utf8')));
  return {
    filename: entry.filename,
    data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
  };
});

const chromeZipPath = join(releaseDir, 'carryon-chrome-edge-mv3.zip');
const chromeZip = buildZip(chromeEntries);
writeFileSync(chromeZipPath, chromeZip);
console.log(`[package] Chrome/Edge MV3 → ${chromeZipPath} (${(chromeZip.length / 1024).toFixed(1)} kB)`);

// ── 2. Firefox MV3 ZIP (adds browser_specific_settings.gecko) ────────────────
const firefoxEntries = chromeEntries.map((entry) => {
  if (entry.filename.replace(/\\/g, '/') !== 'manifest.json') return entry;
  const manifest = JSON.parse(entry.data.toString('utf8'));
  const firefoxManifest = {
    ...manifest,
    background: {
      scripts: [manifest.background.service_worker],
      type: 'module',
    },
    browser_specific_settings: {
      gecko: {
        id: 'carryon@westrel.tech',
        strict_min_version: '140.0',
        data_collection_permissions: {
          required: ['none'],
          optional: ['authenticationInfo'],
        },
      },
    },
  };
  return {
    filename: entry.filename,
    data: Buffer.from(JSON.stringify(firefoxManifest, null, 2), 'utf8'),
  };
});

const firefoxZipPath = join(releaseDir, 'carryon-firefox-mv3.zip');
const firefoxZip = buildZip(firefoxEntries);
writeFileSync(firefoxZipPath, firefoxZip);
console.log(`[package] Firefox MV3     → ${firefoxZipPath} (${(firefoxZip.length / 1024).toFixed(1)} kB)`);
