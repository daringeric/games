// Writes sw.js into the build: offline/worker.js with the list of files to
// keep and a version made from what is in them.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/** Only for link previews and the browser's install window: nothing the game itself shows. */
const NOT_KEPT = /^(og-image|shot-)|\.map$/;

/** The files to keep, the page itself as './', and a version that changes when any of them (or the worker) does. */
export function offlineList(files: ReadonlyMap<string, string | Uint8Array>, worker: string): { files: string[]; version: string } {
  const kept = [...files.keys()].filter((name) => !NOT_KEPT.test(name)).sort();
  const hash = createHash('sha256').update(worker);
  for (const name of kept) hash.update(`\n${name}\n`).update(files.get(name)!);
  return { files: kept.map((name) => (name === 'index.html' ? './' : name)), version: hash.digest('hex').slice(0, 12) };
}

export function offline(): Plugin {
  let publicDir = '';
  return {
    name: 'offline',
    apply: 'build',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const files = new Map<string, string | Uint8Array>();
        for (const [name, part] of Object.entries(bundle)) files.set(name, part.type === 'chunk' ? part.code : part.source);
        for (const entry of readdirSync(publicDir, { withFileTypes: true })) if (entry.isFile()) files.set(entry.name, readFileSync(join(publicDir, entry.name)));
        if (!files.has('index.html')) this.error('offline: the page is not in the build yet');
        const worker = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
        const list = offlineList(files, worker);
        const source = `const VERSION = ${JSON.stringify(list.version)};\nconst FILES = ${JSON.stringify(list.files)};\n${worker}`;
        this.emitFile({ type: 'asset', fileName: 'sw.js', source });
      },
    },
  };
}
