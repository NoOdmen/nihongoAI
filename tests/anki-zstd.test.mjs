import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { constants, zstdCompressSync } from 'node:zlib';

const script = fileURLToPath(new URL('../scripts/anki-zstd.mjs', import.meta.url));
const maxBytes = 128 * 1024 * 1024;
const skippableFrame = Buffer.from('502a4d1800000000', 'hex');

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'anki-zstd-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'private source.zstd');
  const output = join(dir, 'private destination');
  return {
    input,
    output,
    unpack(limit, destination = output) {
      const result = spawnSync(process.execPath, [script, input, destination, String(limit)], {
        encoding: 'utf8',
        timeout: 10_000
      });
      assert.ifError(result.error);
      assert.equal(result.signal, null);
      assert.equal(result.stdout, '');
      return result;
    }
  };
}

function assertRejected(result, status, message) {
  assert.equal(result.status, status);
  assert.equal(result.stderr.trim(), message);
}

test('decodes an ordinary frame with a checksum and several blocks', (t) => {
  const { input, output, unpack } = fixture(t);
  const content = Buffer.from('日本語の例文\n'.repeat(12_000));
  const frame = zstdCompressSync(content, { params: { [constants.ZSTD_c_checksumFlag]: 1 } });
  writeFileSync(input, frame);

  const result = unpack(content.length);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.deepEqual(readFileSync(output), content);
  assert.deepEqual(readFileSync(input), frame);
});

test('decodes an empty frame at limit zero', (t) => {
  const { input, output, unpack } = fixture(t);
  writeFileSync(input, zstdCompressSync(Buffer.alloc(0)));

  const result = unpack(0);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(output).length, 0);
});

test('decodes a frame with an eight-byte content size and ignores the unused bit', (t) => {
  const { input, output, unpack } = fixture(t);
  writeFileSync(input, Buffer.from('28b52ffdf0010000000000000009000061', 'hex'));

  const result = unpack(1);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(output, 'utf8'), 'a');
});

test('decodes RLE blocks and a zero dictionary ID', (t) => {
  const { input, output, unpack } = fixture(t);
  // Single segment, four-byte dictionary ID of zero, FCS of 6, two RLE blocks.
  writeFileSync(input, Buffer.from('28b52ffd2300000000061a0000611b000062', 'hex'));

  const result = unpack(6);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(output, 'utf8'), 'aaabbb');
});

test('rejects truncation, corrupt checksums, and extra frames or bytes', (t) => {
  const { input, output, unpack } = fixture(t);
  const withoutChecksum = zstdCompressSync(Buffer.from('sensitive content'));
  const withChecksum = zstdCompressSync(Buffer.from('sensitive content'), {
    params: { [constants.ZSTD_c_checksumFlag]: 1 }
  });
  const badChecksum = Buffer.from(withChecksum);
  badChecksum[badChecksum.length - 1] ^= 0xff;
  for (const corrupted of [
    withoutChecksum.subarray(0, 4),
    withoutChecksum.subarray(0, 5),
    withoutChecksum.subarray(0, 8),
    withoutChecksum.subarray(0, -1),
    withChecksum.subarray(0, -1),
    badChecksum,
    Buffer.concat([withoutChecksum, Buffer.from([0])]),
    Buffer.concat([withoutChecksum, withoutChecksum]),
    Buffer.concat([withoutChecksum, skippableFrame]),
    skippableFrame
  ]) {
    writeFileSync(input, corrupted);
    assertRejected(unpack(100), 3, 'Invalid Zstandard frame.');
    assert.equal(existsSync(output), false);
  }
});

test('rejects invalid flags, dictionary IDs, block types, block sizes and declared output', (t) => {
  const { input, output, unpack } = fixture(t);
  for (const hex of [
    '28b52ffd2800010000',   // Reserved header bit.
    '28b52ffd210100010000', // Nonzero dictionary ID.
    '28b52ffd2000070000',   // Reserved block type.
    '28b52ffd200003000061', // RLE payload larger than a zero-sized frame window.
    '28b52ffd0000050000',   // Compressed block with no literals or sequences header.
    '28b52ffd20010b0000',   // RLE block without its stored byte.
    '28b52ffd20010a000061', // Missing final block.
    '28b52ffd20010b00006100', // Data after the final RLE block.
    '28b52ffd200113000061', // Block larger than the frame window.
    '28b52ffd200209000061'  // One decoded byte with two declared in the frame.
  ]) {
    writeFileSync(input, Buffer.from(hex, 'hex'));
    assertRejected(unpack(100), 3, 'Invalid Zstandard frame.');
    assert.equal(existsSync(output), false);
  }
});

test('enforces the output limit with and without a declared content size', (t) => {
  const { input, output, unpack } = fixture(t);
  const content = Buffer.alloc(40_000, 97);
  const knownSize = zstdCompressSync(content);
  const unknownSize = zstdCompressSync(content, { params: { [constants.ZSTD_c_contentSizeFlag]: 0 } });
  for (const frame of [knownSize, unknownSize]) {
    writeFileSync(input, frame);
    assertRejected(unpack(content.length - 1), 4, 'Zstandard size limit exceeded.');
    assert.equal(existsSync(output), false);
  }
  const result = unpack(content.length);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(output), content);
});

test('rejects oversized input, windows, and 64-bit content sizes', (t) => {
  const { input, output, unpack } = fixture(t);
  for (const hex of [
    '28b52ffd0089010000', // Window of 128 MiB plus one mantissa step.
    '28b52ffd00ff010000', // Maximum representable window.
    '28b52ffde0ffffffffffffffff010000' // 2^64 - 1 content size.
  ]) {
    writeFileSync(input, Buffer.from(hex, 'hex'));
    assertRejected(unpack(maxBytes), 4, 'Zstandard size limit exceeded.');
    assert.equal(existsSync(output), false);
  }
  truncateSync(input, maxBytes + 1);
  assertRejected(unpack(maxBytes), 4, 'Zstandard size limit exceeded.');
  assert.equal(existsSync(output), false);
});

test('reports argument and I/O errors without writing over existing files', (t) => {
  const { input, output, unpack } = fixture(t);
  assertRejected(unpack(100), 2, 'Invalid arguments or I/O error.');
  const frame = zstdCompressSync(Buffer.from('test'));
  writeFileSync(input, frame);
  assertRejected(unpack(-1), 2, 'Invalid arguments or I/O error.');
  assertRejected(unpack(maxBytes + 1), 2, 'Invalid arguments or I/O error.');
  assert.equal(existsSync(output), false);

  writeFileSync(output, 'existing file');
  assertRejected(unpack(100), 2, 'Invalid arguments or I/O error.');
  assert.equal(readFileSync(output, 'utf8'), 'existing file');
  assertRejected(unpack(100, input), 2, 'Invalid arguments or I/O error.');
  assert.deepEqual(readFileSync(input), frame);
});
