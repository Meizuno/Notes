/**
 * Compress the built assets once, so the server never has to.
 *
 * Writes `foo.js.br` and `foo.js.gz` beside every compressible file in the
 * build. The server picks one by what the browser says it accepts and sends
 * it as it is (see server/notes/shared/api/spa.py, Assets); nothing is
 * compressed per request. Forma's script, as it is.
 *
 * Why not leave it to the server, or to what is in front of it:
 *
 *   - The production Traefik has no compress middleware, so an uncompressed
 *     response reaches the browser uncompressed. The entry bundle is 594 kB.
 *   - Starlette's GZipMiddleware would compress that bundle on every request,
 *     at roughly fifteen milliseconds of CPU each, on a deployment with half
 *     a core and an event loop to run on it.
 *   - Here it costs about ten seconds of CI, once.
 *
 * Measured on Forma's build: 3.89 MB of compressible assets become 1.01 MB
 * with gzip and 0.76 MB with brotli; on the entry bundle alone its server went
 * from 247 to 397 requests a second.
 *
 * Run as: node scripts/squeeze.mjs dist
 */
import { readdirSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { join, extname } from "node:path";
import { gzipSync, brotliCompressSync, constants } from "node:zlib";

// The same set the server will look for a squeezed copy of. Anything already
// compressed — the mp4s, the pngs — only gets bigger, so it is left alone.
const WORTH_IT = new Set([
  ".js", ".css", ".html", ".svg", ".json", ".webmanifest", ".xml", ".txt", ".map",
]);

// Below this the saving is smaller than the per-file overhead, and a request
// for it was never the problem.
const FLOOR = 1024;

const root = process.argv[2];
if (!root) {
  console.error("usage: node scripts/squeeze.mjs <dir>");
  process.exit(2);
}

let plain = 0, gzipped = 0, brotlied = 0, files = 0;

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      walk(path);
      continue;
    }
    if (!WORTH_IT.has(extname(path))) continue;
    const source = readFileSync(path);
    if (source.length < FLOOR) continue;

    const gz = gzipSync(source, { level: 9 });
    // Quality 11 is brotli's slowest and smallest, which is the right trade
    // for something compressed once and served for the life of a release.
    const br = brotliCompressSync(source, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 11,
        [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
      },
    });
    writeFileSync(`${path}.gz`, gz);
    writeFileSync(`${path}.br`, br);

    plain += source.length;
    gzipped += gz.length;
    brotlied += br.length;
    files++;
  }
}

walk(root);

const mb = (n) => (n / 1048576).toFixed(2);
const off = (n) => (100 - (n / plain) * 100).toFixed(0);
console.log(
  files
    ? `squeezed ${files} files: ${mb(plain)} MB → gzip ${mb(gzipped)} MB (${off(gzipped)}% off) → brotli ${mb(brotlied)} MB (${off(brotlied)}% off)`
    : `nothing to squeeze in ${root}`,
);
