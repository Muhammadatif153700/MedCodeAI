const crypto = require('crypto');

const LN2 = Math.LN2;

/**
 * Standard Bloom filter backed by a real bit array with k hash
 * positions derived from a SHA-256 digest (double hashing).
 *
 * - add(): idempotent; duplicate insertion does not set additional bits.
 * - has(): false negatives are impossible for a correctly built, current
 *   filter; false positives are possible. The configured rate is a sizing target.
 */
class BloomFilter {
  constructor({ capacity, falsePositiveRate }) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new Error('Bloom filter capacity must be a positive integer');
    }
    if (!(falsePositiveRate > 0 && falsePositiveRate < 1)) {
      throw new Error('Bloom filter false positive rate must be between 0 and 1');
    }
    this.capacity = capacity;
    this.falsePositiveRate = falsePositiveRate;
    this.bitCount = Math.max(1, Math.ceil((-capacity * Math.log(falsePositiveRate)) / (LN2 * LN2)));
    this.hashCount = Math.max(1, Math.round((this.bitCount / capacity) * LN2));
    this.bits = Buffer.alloc(Math.ceil(this.bitCount / 8));
    this.inserted = 0;
  }

  static fromJSON(data) {
    if (!data || typeof data !== 'object') throw new Error('Invalid Bloom filter snapshot');
    const filter = new BloomFilter({
      capacity: data.capacity,
      falsePositiveRate: data.falsePositiveRate,
    });
    if (data.bitCount !== filter.bitCount || data.hashCount !== filter.hashCount) {
      throw new Error('Bloom filter snapshot parameters do not match');
    }
    const bits = Buffer.from(String(data.bitsBase64 || ''), 'base64');
    if (bits.length !== filter.bits.length) throw new Error('Bloom filter snapshot is truncated');
    filter.bits = bits;
    filter.inserted = Number.isInteger(data.inserted) ? data.inserted : 0;
    return filter;
  }

  toJSON() {
    return {
      capacity: this.capacity,
      falsePositiveRate: this.falsePositiveRate,
      bitCount: this.bitCount,
      hashCount: this.hashCount,
      inserted: this.inserted,
      bitsBase64: this.bits.toString('base64'),
    };
  }

  indexes(value) {
    const digest = crypto.createHash('sha256').update(String(value)).digest();
    const h1 = digest.readUInt32BE(0);
    // Ensure the step is odd and non-zero so the double-hash sequence covers
    // the whole bit array well for power-of-two-sized filters.
    const h2 = (digest.readUInt32BE(4) | 1) >>> 0;
    const positions = new Array(this.hashCount);
    for (let i = 0; i < this.hashCount; i += 1) {
      positions[i] = (h1 + i * h2) % this.bitCount;
    }
    return positions;
  }

  /** @returns {boolean} true when new bits were set */
  add(value) {
    let changed = false;
    for (const position of this.indexes(value)) {
      const mask = 1 << (position & 7);
      if (!(this.bits[position >> 3] & mask)) changed = true;
      this.bits[position >> 3] |= mask;
    }
    if (changed) this.inserted += 1;
    return changed;
  }

  has(value) {
    for (const position of this.indexes(value)) {
      if ((this.bits[position >> 3] & (1 << (position & 7))) === 0) return false;
    }
    return true;
  }

  /** Theoretical false positive probability at the current fill level. */
  estimatedFalsePositiveRate() {
    return (1 - Math.exp((-this.hashCount * this.inserted) / this.bitCount)) ** this.hashCount;
  }

  /** Number of bits currently set to 1. */
  setBitCount() {
    let count = 0;
    for (let i = 0; i < this.bits.length; i += 1) {
      let byte = this.bits[i];
      while (byte) {
        count += byte & 1;
        byte >>= 1;
      }
    }
    return count;
  }
}

/**
 * Computes the theoretical false positive rate for given parameters.
 */
function theoreticalFalsePositiveRate({ capacity, falsePositiveRate, itemCount, hashCount, bitCount }) {
  const bits = bitCount ?? Math.max(1, Math.ceil((-capacity * Math.log(falsePositiveRate)) / (LN2 * LN2)));
  const hashes = hashCount ?? Math.max(1, Math.round((bits / capacity) * LN2));
  return (1 - Math.exp((-hashes * itemCount) / bits)) ** hashes;
}

module.exports = {
  BloomFilter,
  theoreticalFalsePositiveRate,
};
