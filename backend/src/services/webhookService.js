/**
 * webhookService.js — Hardened outbound webhook delivery with SSRF protection.
 *
 * Security controls:
 * - Strict HTTPS-only URL validation with embedded-credential rejection.
 * - Hostname allowlist enforcement via WEBHOOK_ALLOWED_HOSTS.
 * - IP literal, localhost, and internal-suffix blocking.
 * - Pre-connection DNS resolution rejecting any private, loopback, link-local,
 *   reserved, or cloud-metadata IPv4/IPv6 addresses (including IPv4-mapped IPv6).
 * - Pinned IP connection via custom https.Agent lookup to prevent DNS rebinding.
 * - Proxy env inheritance disabled (`proxy: false`), redirects disabled (`maxRedirects: 0`),
 *   connection/response timeouts + AbortController deadline, and 1 MB size limits.
 * - Sanitized responses and error messages (no raw bodies or internal IPs leaked).
 */

import dns from "node:dns";
import https from "node:https";
import net from "node:net";
import axios from "axios";

const MAX_WEBHOOK_BYTES = 1024 * 1024; // 1 MB
const DEFAULT_WEBHOOK_TIMEOUT_MS = 5000;

class WebhookValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "WebhookValidationError";
  }
}

const ipv4ToInt = (ip) => {
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
};

const inIpv4Cidr = (ipInt, baseIp, prefix) => {
  const baseInt = ipv4ToInt(baseIp);
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
};

const ipv6ToBigInt = (ip) => {
  const withoutZone = ip.split("%")[0].toLowerCase();
  const doubleColonParts = withoutZone.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side) => {
    if (!side) return [];
    const tokens = side.split(":");
    const hextets = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.includes(".")) {
        // Embedded IPv4 must be the final segment
        if (i !== tokens.length - 1) return null;
        const v4 = ipv4ToInt(token);
        if (v4 === null) return null;
        hextets.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        hextets.push(Number.parseInt(token, 16));
      }
    }
    return hextets;
  };

  const left = parseSide(doubleColonParts[0]);
  if (left === null) return null;

  let fullHextets;
  if (doubleColonParts.length === 2) {
    const right = parseSide(doubleColonParts[1]);
    if (right === null) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    fullHextets = [...left, ...new Array(missing).fill(0), ...right];
  } else {
    if (left.length !== 8) return null;
    fullHextets = left;
  }

  let value = 0n;
  for (const h of fullHextets) {
    value = (value << 16n) | BigInt(h);
  }
  return value;
};

const inIpv6Cidr = (ipBigInt, baseIp, prefix) => {
  const base = ipv6ToBigInt(baseIp);
  const shift = BigInt(128 - prefix);
  return (ipBigInt >> shift) === (base >> shift);
};

const isRestrictedIpv4Int = (ipInt) => {
  const restrictedCidrs = [
    ["0.0.0.0", 8],       // "This" network
    ["10.0.0.0", 8],      // Private RFC 1918
    ["100.64.0.0", 10],   // Carrier-grade NAT RFC 6598
    ["127.0.0.0", 8],     // Loopback
    ["169.254.0.0", 16],  // Link-local & cloud metadata (169.254.169.254)
    ["172.16.0.0", 12],   // Private RFC 1918
    ["192.0.0.0", 24],    // IETF protocol assignments
    ["192.0.2.0", 24],    // TEST-NET-1
    ["192.88.99.0", 24],  // 6to4 relay anycast
    ["192.168.0.0", 16],  // Private RFC 1918
    ["198.18.0.0", 15],   // Benchmarking
    ["198.51.100.0", 24], // TEST-NET-2
    ["203.0.113.0", 24],  // TEST-NET-3
    ["224.0.0.0", 4],     // Multicast
    ["240.0.0.0", 4],     // Reserved / broadcast
  ];

  return restrictedCidrs.some(([base, prefix]) => inIpv4Cidr(ipInt, base, prefix));
};

/**
 * Returns true if an IPv4 or IPv6 address is private, loopback, link-local,
 * reserved, multicast, or cloud metadata (fails closed on unparseable inputs).
 */
export const isRestrictedIp = (ip) => {
  if (typeof ip !== "string" || ip.trim() === "") return true;
  const trimmed = ip.trim();
  if (trimmed.includes("%")) return true; // Reject scoped zone IDs

  const ipType = net.isIP(trimmed);
  if (ipType === 4) {
    const ipInt = ipv4ToInt(trimmed);
    return ipInt === null || isRestrictedIpv4Int(ipInt);
  }

  if (ipType === 6) {
    const ipBigInt = ipv6ToBigInt(trimmed);
    if (ipBigInt === null) return true;

    // Check IPv4-mapped IPv6 (::ffff:0:0/96) against IPv4 restrictions
    if (inIpv6Cidr(ipBigInt, "::ffff:0:0", 96)) {
      const embeddedV4 = Number(ipBigInt & 0xffffffffn) >>> 0;
      return isRestrictedIpv4Int(embeddedV4);
    }

    const restrictedV6Cidrs = [
      ["::", 96],          // Unspecified (::), loopback (::1), & deprecated IPv4-compatible
      ["64:ff9b::", 96],   // NAT64 well-known prefix
      ["64:ff9b:1::", 48], // NAT64 local-use prefix
      ["100::", 64],       // Discard-only
      ["2001::", 32],      // Teredo
      ["2001:2::", 48],    // Benchmarking
      ["2001:db8::", 32],  // Documentation
      ["fc00::", 7],       // Unique Local Address (private IPv6, includes fd00:ec2::254)
      ["fe80::", 10],      // Link-local
      ["fec0::", 10],      // Deprecated site-local
      ["ff00::", 8],       // Multicast
    ];

    return restrictedV6Cidrs.some(([base, prefix]) => inIpv6Cidr(ipBigInt, base, prefix));
  }

  return true;
};

export const getAllowedWebhookHosts = () =>
  (process.env.WEBHOOK_ALLOWED_HOSTS || "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

const isBlockedHostname = (hostname) =>
  hostname === "localhost" ||
  hostname.endsWith(".localhost") ||
  hostname.endsWith(".local") ||
  hostname.endsWith(".internal");

/**
 * Validates static URL properties and WEBHOOK_ALLOWED_HOSTS allowlist.
 * @returns {URL} Parsed URL object.
 */
export const validateWebhookUrl = (url) => {
  if (typeof url !== "string" || url.trim() === "") {
    throw new WebhookValidationError("Invalid webhook URL");
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(url.trim());
  } catch {
    throw new WebhookValidationError("Invalid webhook URL");
  }

  if (parsedUrl.protocol !== "https:") {
    throw new WebhookValidationError("Only HTTPS webhook URLs are allowed");
  }

  if (parsedUrl.username || parsedUrl.password) {
    throw new WebhookValidationError("Webhook URL credentials are not allowed");
  }

  const hostname = parsedUrl.hostname.toLowerCase().replace(/\.+$/, "");
  const unbracketedHost =
    hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;

  if (!unbracketedHost || isBlockedHostname(unbracketedHost)) {
    throw new WebhookValidationError("Webhook domain is not allowed");
  }

  // Block all raw IP literals (private, metadata, or public) so DNS allowlist cannot be bypassed
  if (net.isIP(unbracketedHost) !== 0) {
    throw new WebhookValidationError(
      isRestrictedIp(unbracketedHost)
        ? "Webhook target IP address is not allowed"
        : "IP literal webhook URLs are not allowed"
    );
  }

  const allowedHosts = getAllowedWebhookHosts();
  if (!allowedHosts.includes(unbracketedHost)) {
    throw new WebhookValidationError("Webhook domain is not allowed");
  }

  return parsedUrl;
};

/**
 * Creates a custom lookup callback pinned to a single pre-validated IP address
 * so the underlying TLS/TCP socket never performs a second DNS lookup.
 */
export const createPinnedLookup = (expectedHostname, pinnedAddress) => {
  const normalizedExpected = expectedHostname.toLowerCase().replace(/\.+$/, "");

  return (lookupHostname, options, callback) => {
    const cb = typeof options === "function" ? options : callback;
    const normalizedLookup = String(lookupHostname || "")
      .toLowerCase()
      .replace(/\.+$/, "");

    if (normalizedLookup !== normalizedExpected) {
      return cb(new WebhookValidationError("Unexpected webhook hostname"));
    }

    if (options && typeof options === "object" && options.all) {
      return cb(null, [
        { address: pinnedAddress.address, family: pinnedAddress.family },
      ]);
    }

    return cb(null, pinnedAddress.address, pinnedAddress.family);
  };
};

const resolveAndValidateTarget = async (hostname, lookupFn) => {
  let records;
  try {
    records = await lookupFn(hostname, { all: true });
  } catch {
    throw new WebhookValidationError("Webhook host resolution failed");
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new WebhookValidationError("Webhook host resolution failed");
  }

  for (const record of records) {
    if (!record || isRestrictedIp(record.address)) {
      throw new WebhookValidationError("Webhook target IP address is not allowed");
    }
  }

  return records[0];
};

const sanitizeWebhookError = (error) => {
  if (error instanceof WebhookValidationError) {
    return { statusCode: null, message: error.message };
  }

  if (error?.response) {
    const status = error.response.status;
    if (status >= 300 && status < 400) {
      return { statusCode: status, message: "Webhook redirects are not allowed" };
    }
    return { statusCode: status, message: "Webhook endpoint returned an error" };
  }

  if (error?.code === "ERR_FR_TOO_MANY_REDIRECTS") {
    return { statusCode: null, message: "Webhook redirects are not allowed" };
  }

  if (
    error?.code === "ECONNABORTED" ||
    error?.code === "ETIMEDOUT" ||
    error?.code === "ERR_CANCELED"
  ) {
    return { statusCode: null, message: "Webhook request timed out" };
  }

  if (
    error?.code === "ERR_BAD_RESPONSE" ||
    /maxContentLength|maxBodyLength/i.test(error?.message || "")
  ) {
    return {
      statusCode: null,
      message: "Webhook response exceeded maximum allowed size",
    };
  }

  return { statusCode: null, message: "Webhook delivery failed" };
};

const sendWebhook = async (url, payload, options = {}) => {
  const timeoutMs = options.timeoutMs || DEFAULT_WEBHOOK_TIMEOUT_MS;
  const lookupFn = options.lookupFn || dns.promises.lookup;

  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const parsedUrl = validateWebhookUrl(url);
    const hostname = parsedUrl.hostname.toLowerCase().replace(/\.+$/, "");

    // Resolve DNS once, verify every returned IP, and pin the first validated IP
    const pinnedAddress = await resolveAndValidateTarget(hostname, lookupFn);

    const httpsAgent = new https.Agent({
      keepAlive: false,
      timeout: timeoutMs,
      lookup: createPinnedLookup(hostname, pinnedAddress),
    });

    const response = await axios.post(parsedUrl.toString(), payload, {
      headers: {
        "Content-Type": "application/json",
      },
      httpsAgent,
      proxy: false,
      timeout: timeoutMs,
      signal: controller.signal,
      maxRedirects: 0,
      maxBodyLength: MAX_WEBHOOK_BYTES,
      maxContentLength: MAX_WEBHOOK_BYTES,
    });

    if (response.status >= 300 && response.status < 400) {
      return {
        success: false,
        statusCode: response.status,
        message: "Webhook redirects are not allowed",
      };
    }

    return {
      success: true,
      statusCode: response.status,
      message: "Webhook sent successfully",
    };
  } catch (error) {
    const sanitized = sanitizeWebhookError(error);
    console.error("Webhook failed:", sanitized.message);

    return {
      success: false,
      statusCode: sanitized.statusCode,
      message: sanitized.message,
    };
  } finally {
    clearTimeout(abortTimer);
  }
};

export default sendWebhook;
