#!/usr/bin/env node
/**
 * generate-sw.js — Post-build script for Rayuela PWA
 *
 * Scans dist/ and injects a precache manifest into dist/sw.js
 * so the service worker knows about every static asset at install time.
 *
 * Run after `vite build`:
 *   node generate-sw.js
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const DIST_DIR = join(__dirname, 'dist');
const SW_FILE = join(DIST_DIR, 'sw.js');
const BASE_PATH = '/app/';

// Files to skip (the SW itself should not precache itself)
const SKIP_FILES = new Set(['sw.js', '.DS_Store']);

/**
 * Recursively collect all files under a directory.
 */
function walkDir(dir) {
    const results = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...walkDir(fullPath));
        } else if (!SKIP_FILES.has(entry.name)) {
            results.push(fullPath);
        }
    }
    return results;
}

/**
 * Create a short content hash for cache-busting.
 */
function hashFile(filePath) {
    const content = readFileSync(filePath);
    return createHash('md5').update(content).digest('hex').slice(0, 8);
}

// ── Main ─────────────────────────────────────────────────────────────

const allFiles = walkDir(DIST_DIR);

// Build manifest entries
const manifest = allFiles.map(filePath => {
    const rel = relative(DIST_DIR, filePath);
    const url = BASE_PATH + posix.normalize(rel.split('\\').join('/'));
    const revision = hashFile(filePath);
    return { url, revision };
});

// Generate a global cache version from all individual hashes
const globalHash = createHash('md5')
    .update(manifest.map(e => e.revision).join(''))
    .digest('hex')
    .slice(0, 10);

const cacheName = `rayuela-v${globalHash}`;

// Read the SW template
let swContent = readFileSync(SW_FILE, 'utf8');

// Inject the manifest (replace the placeholder)
const manifestJSON = JSON.stringify(manifest, null, 2);
swContent = swContent.replace(
    /\/\*PRECACHE_MANIFEST\*\/\[\]/,
    manifestJSON
);

// Inject the cache version
swContent = swContent.replace(
    /\/\*CACHE_VERSION\*\//,
    cacheName
);

// Write back
writeFileSync(SW_FILE, swContent, 'utf8');

console.log(`✅ SW precache manifest generated: ${manifest.length} files`);
console.log(`   Cache name: ${cacheName}`);

// Print summary by type
const byExt = {};
for (const entry of manifest) {
    const ext = entry.url.split('.').pop() || 'other';
    byExt[ext] = (byExt[ext] || 0) + 1;
}
for (const [ext, count] of Object.entries(byExt).sort((a, b) => b[1] - a[1])) {
    console.log(`   .${ext}: ${count} files`);
}
