import { readFileSync, writeFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Нужны входной и выходной пути');
writeFileSync(output, zstdDecompressSync(readFileSync(input), { maxOutputLength: 128 * 1024 * 1024 }));
