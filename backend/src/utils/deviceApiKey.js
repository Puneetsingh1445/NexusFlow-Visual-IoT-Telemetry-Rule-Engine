/**
 * deviceApiKey.js — Cryptographic utilities for IoT device API keys.
 *
 * - Keys use the format: nf_dev_<64 lowercase hex characters> (256-bit entropy).
 * - Only the SHA-256 hash of a key is stored in MongoDB.
 * - Constant-time comparison is used when verifying hashes.
 */

import crypto from "node:crypto";

export const DEVICE_API_KEY_PREFIX = "nf_dev_";
export const DEVICE_API_KEY_REGEX = /^nf_dev_[a-f0-9]{64}$/;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

/**
 * Compute the SHA-256 hex digest for a raw device API key.
 * @param {string} rawKey
 * @returns {string}
 */
export const hashDeviceApiKey = (rawKey) => {
  return crypto.createHash("sha256").update(rawKey, "utf8").digest("hex");
};

/**
 * Generate a new random device API key along with its SHA-256 hash and safe display prefix.
 * @returns {{ rawKey: string, keyHash: string, keyPrefix: string }}
 */
export const generateDeviceApiKeyPair = () => {
  const randomSecret = crypto.randomBytes(32).toString("hex");
  const rawKey = `${DEVICE_API_KEY_PREFIX}${randomSecret}`;
  const keyHash = hashDeviceApiKey(rawKey);
  const keyPrefix = rawKey.slice(0, 15);

  return { rawKey, keyHash, keyPrefix };
};

/**
 * Check that a candidate key matches the expected NexusFlow device key format.
 * @param {unknown} rawKey
 * @returns {boolean}
 */
export const isValidDeviceApiKeyFormat = (rawKey) => {
  return typeof rawKey === "string" && DEVICE_API_KEY_REGEX.test(rawKey.trim());
};

/**
 * Compare two SHA-256 hex hashes in constant time to prevent timing attacks.
 * @param {string} hashA
 * @param {string} hashB
 * @returns {boolean}
 */
export const constantTimeHashMatch = (hashA, hashB) => {
  if (
    typeof hashA !== "string" ||
    typeof hashB !== "string" ||
    !SHA256_HEX_REGEX.test(hashA) ||
    !SHA256_HEX_REGEX.test(hashB)
  ) {
    return false;
  }

  const bufA = Buffer.from(hashA, "hex");
  const bufB = Buffer.from(hashB, "hex");

  if (bufA.length !== bufB.length) {
    return false;
  }

  return crypto.timingSafeEqual(bufA, bufB);
};
