import { closeSync, constants as fsConstants, fstatSync, openSync, readSync, writeFileSync } from 'node:fs';
import { constants as zstdConstants, zstdDecompressSync } from 'node:zlib';

const MAX_FILE_BYTES = 128 * 1024 * 1024;
const MAX_WINDOW_LOG = 27;
const MAX_WINDOW_BYTES = 2 ** MAX_WINDOW_LOG;
const MAX_BLOCK_BYTES = 128 * 1024;
const ZSTD_MAGIC = 0xfd2fb528;

const ARGUMENT_OR_IO = 2;
const INVALID_FRAME = 3;
const SIZE_LIMIT = 4;

const ERROR_MESSAGES = {
  [ARGUMENT_OR_IO]: 'Invalid arguments or I/O error.',
  [INVALID_FRAME]: 'Invalid Zstandard frame.',
  [SIZE_LIMIT]: 'Zstandard size limit exceeded.'
};

class UnpackError extends Error {
  constructor(status) {
    super(ERROR_MESSAGES[status]);
    this.status = status;
  }
}

function requireFrame(condition) {
  if (!condition) throw new UnpackError(INVALID_FRAME);
}

function readInput(path) {
  const fd = openSync(path, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK ?? 0));
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile()) throw new UnpackError(ARGUMENT_OR_IO);
    if (stats.size > MAX_FILE_BYTES) throw new UnpackError(SIZE_LIMIT);

    // Reserve one byte to detect growth after fstat without reading the whole file.
    const input = Buffer.allocUnsafe(stats.size + 1);
    let offset = 0;
    while (offset < input.length) {
      const count = readSync(fd, input, offset, input.length - offset, null);
      if (count === 0) break;
      offset += count;
    }
    if (offset > MAX_FILE_BYTES) throw new UnpackError(SIZE_LIMIT);
    if (offset !== stats.size) throw new UnpackError(ARGUMENT_OR_IO);
    return input.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}

// RFC 8878 §3.1.1. Node's decoder can return output for a truncated frame or
// ignore bytes after the first frame, so check the envelope before decoding.
function inspectFrame(input, outputLimit) {
  requireFrame(input.length >= 5 && input.readUInt32LE(0) === ZSTD_MAGIC);
  const descriptor = input[4];
  requireFrame((descriptor & 0x08) === 0);

  const singleSegment = (descriptor & 0x20) !== 0;
  const hasChecksum = (descriptor & 0x04) !== 0;
  const dictionaryBytes = [0, 1, 2, 4][descriptor & 0x03];
  const contentSizeBytes = [singleSegment ? 1 : 0, 2, 4, 8][descriptor >>> 6];
  let offset = 5;

  requireFrame(input.length >= offset + Number(!singleSegment) + dictionaryBytes + contentSizeBytes);
  let windowSize;
  if (!singleSegment) {
    const windowDescriptor = input[offset++];
    const base = 2 ** (10 + (windowDescriptor >>> 3));
    windowSize = base + (base / 8) * (windowDescriptor & 0x07);
  }

  // The importer has no external dictionaries. A zero ID can be decoded without one.
  if (dictionaryBytes > 0) {
    requireFrame(input.readUIntLE(offset, dictionaryBytes) === 0);
    offset += dictionaryBytes;
  }

  let contentSize;
  if (contentSizeBytes > 0) {
    const size = contentSizeBytes === 8
      ? input.readBigUInt64LE(offset)
      : BigInt(input.readUIntLE(offset, contentSizeBytes) + (contentSizeBytes === 2 ? 256 : 0));
    if (size > BigInt(outputLimit)) throw new UnpackError(SIZE_LIMIT);
    contentSize = Number(size);
    offset += contentSizeBytes;
  }

  if (singleSegment) windowSize = contentSize;
  if (windowSize > MAX_WINDOW_BYTES) throw new UnpackError(SIZE_LIMIT);
  const blockLimit = Math.min(windowSize, MAX_BLOCK_BYTES);

  let lastBlock;
  do {
    requireFrame(input.length >= offset + 3);
    const header = input.readUIntLE(offset, 3);
    lastBlock = (header & 1) !== 0;
    const type = (header >>> 1) & 3;
    const size = header >>> 3;
    // RLE stores one byte even when the header declares additional output bytes.
    const storedSize = type === 1 ? 1 : size;
    requireFrame(type !== 3 && size <= blockLimit && storedSize <= blockLimit);
    // Compressed blocks have both a literals header and a sequences header.
    requireFrame(type !== 2 || size >= 2);
    offset += 3 + storedSize;
    requireFrame(offset <= input.length);
  } while (!lastBlock);

  requireFrame(offset + (hasChecksum ? 4 : 0) === input.length);
  return contentSize;
}

function decompress(input, outputLimit) {
  const contentSize = inspectFrame(input, outputLimit);
  let decoded;
  try {
    decoded = zstdDecompressSync(input, {
      info: true,
      maxOutputLength: Math.max(1, outputLimit),
      params: { [zstdConstants.ZSTD_d_windowLogMax]: MAX_WINDOW_LOG }
    });
  } catch (error) {
    if (error.code === 'ERR_BUFFER_TOO_LARGE' || error.code === 'ZSTD_error_frameParameter_windowTooLarge') {
      throw new UnpackError(SIZE_LIMIT);
    }
    throw new UnpackError(INVALID_FRAME);
  }

  if (decoded.buffer.length > outputLimit) throw new UnpackError(SIZE_LIMIT);
  requireFrame(decoded.engine.bytesWritten === input.length);
  requireFrame(contentSize === undefined || decoded.buffer.length === contentSize);
  return decoded.buffer;
}

function run(args) {
  const [inputPath, outputPath, limitArg] = args;
  if (args.length !== 3 || !inputPath || !outputPath || !/^[0-9]+$/.test(limitArg)) {
    throw new UnpackError(ARGUMENT_OR_IO);
  }
  const limit = Number(limitArg);
  if (limit > MAX_FILE_BYTES) throw new UnpackError(ARGUMENT_OR_IO);

  const output = decompress(readInput(inputPath), limit);
  writeFileSync(outputPath, output, { flag: 'wx', mode: 0o600 });
}

try {
  run(process.argv.slice(2));
} catch (error) {
  const status = error instanceof UnpackError ? error.status : ARGUMENT_OR_IO;
  process.stderr.write(`${ERROR_MESSAGES[status]}\n`);
  process.exitCode = status;
}
