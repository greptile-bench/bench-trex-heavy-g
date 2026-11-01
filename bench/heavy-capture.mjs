// Writes the files that make this repository's environment capture the size of greptilia's (decision 156: a 9.6 GiB
// work tree of 469k files; image layers of 1865 MiB rootfs and 2568 MiB environment at zstd -3). Every byte comes
// from one AES-CTR keystream with a fixed key, so each build writes the same files.
//
// Usage: node bench/heavy-capture.mjs [scale]. A scale below 1 writes that fraction of each set's files, for a local check.
import { createCipheriv, createHash } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const KIB = 1024
const MIB = 1024 * KIB
const scale = Number(process.argv[2] ?? '1')
if (!(scale > 0 && scale <= 1)) throw new Error('scale must be in (0, 1]')

// The part of each file that is keystream; the rest is text that zstd shrinks to almost nothing. Tuned so the repo's
// tar is about 2.5 GiB at zstd -3 and the rootfs about 1.8 GiB.
const REPO_RANDOM = 0.19
const ROOTFS_RANDOM = 0.365

const sets = [
  // node_modules-like: 3,000 packages of 150 small files (1 to 6 KiB), 450,000 files, about 1.5 GiB.
  { root: 'node_modules/@heavy', dirs: 3000, files: 150, min: 1 * KIB, max: 6 * KIB, random: REPO_RANDOM, name: (d, f) => join('p-' + d, ['lib', 'dist', 'src'][f % 3], 'm-' + f + '.js') },
  // Build output: 200 directories of 100 files (64 to 800 KiB), 20,000 files, about 8.1 GiB.
  { root: '.heavy/build', dirs: 200, files: 100, min: 64 * KIB, max: 800 * KIB, random: REPO_RANDOM, name: (d, f) => join('d-' + d, 'b-' + f + '.bin') },
  // Outside the repository, so in the rootfs layer: 48 files of 96 MiB, 4.5 GiB.
  { root: join(homedir(), '.cache/bench-heavy'), dirs: 1, files: 48, min: 96 * MIB, max: 96 * MIB, random: ROOTFS_RANDOM, name: (d, f) => 'blob-' + f + '.bin' },
]

const cipher = createCipheriv('aes-256-ctr', createHash('sha256').update('bench-trex-heavy').digest(), Buffer.alloc(16))
const zeros = Buffer.alloc(96 * MIB)
const keystream = (n) => cipher.update(zeros.subarray(0, n))
const uint = () => keystream(4).readUInt32LE(0)

const vocabulary = ['export', 'const', 'function', 'return', 'require', 'module', 'value', 'options', 'index', 'default']
const lines = []
for (let i = 0; lines.join('').length < MIB; i++)
  lines.push(vocabulary[uint() % 10] + ' ' + vocabulary[uint() % 10] + i % 97 + ' = ' + vocabulary[uint() % 10] + '(' + (uint() % 1000) + ')\n')
const text = Buffer.from(lines.join('')).subarray(0, MIB)

function content(size, random) {
  const head = Math.round(size * random)
  const parts = [keystream(head)]
  for (let left = size - head; left > 0; ) {
    const offset = uint() % text.length
    const take = Math.min(left, text.length - offset)
    parts.push(text.subarray(offset, offset + take))
    left -= take
  }
  return Buffer.concat(parts, size)
}

let files = 0
let bytes = 0
for (const set of sets) {
  rmSync(set.root, { recursive: true, force: true })
  const count = Math.max(1, Math.round(set.dirs * set.files * scale))
  for (let i = 0; i < count; i++) {
    const d = Math.floor(i / set.files)
    const f = i % set.files
    const size = set.min + (uint() % (set.max - set.min + 1))
    const path = join(set.root, set.name(d, f))
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, content(size, set.random))
    files++
    bytes += size
  }
  console.log('heavy-capture: ' + set.root + ' done, ' + files + ' files, ' + (bytes / MIB).toFixed(0) + ' MiB so far')
}
