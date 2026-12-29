// @ts-check
import { formatErrorMessage } from '@miyoo/schema/errors';
import {
  CORE_JWT_RE,
  CORE_KNOWN_TOKEN_RE,
  CORE_SENSITIVE_KEY_EXACT,
  CORE_SENSITIVE_KEY_SUFFIX_RE,
  CORE_URL_USERINFO_RE,
} from '@miyoo/schema/redaction';

const GLOBAL_URL_USERINFO_RE = new RegExp(CORE_URL_USERINFO_RE.source, 'gi');
const GLOBAL_KNOWN_TOKEN_RE = new RegExp(CORE_KNOWN_TOKEN_RE.source, 'g');
const GLOBAL_JWT_RE = new RegExp(CORE_JWT_RE.source, 'g');
const BEARER_HEADER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const SENSITIVE_KEY_SET = new Set(CORE_SENSITIVE_KEY_EXACT);
const ALREADY_REDACTED_VALUE_RE = /^(?:Bearer\s+)?\[REDACTED(?:_[A-Z]+)?\]$/i;
const KEY_VALUE_SECRET_RE =
  /\b([A-Za-z][A-Za-z0-9_-]{0,63})(\s*[=:]\s*)("[^"]*"|'[^']*'|Bearer\s+[^\s,;})]+|[^\s,;})]+)/gi;

/**
 * 判定字段名是否为敏感凭据键。
 * @param {string} key
 * @returns {boolean}
 */
function isSensitiveKey(key) {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!normalized) return false;
  return SENSITIVE_KEY_SET.has(normalized) || CORE_SENSITIVE_KEY_SUFFIX_RE.test(normalized);
}

/**
 * 脱敏 MCP stderr 日志中的凭据、URL userinfo、JWT、Known Token 与敏感键值对。
 * @param {string} text
 * @returns {string}
 */
export function redactMcpLogText(text) {
  return String(text ?? '')
    .replace(GLOBAL_URL_USERINFO_RE, (match) => match.replace(/:\/\/[^/\s@]+:[^/\s@]+@/, '://***:***@'))
    .replace(GLOBAL_JWT_RE, '[REDACTED_JWT]')
    .replace(GLOBAL_KNOWN_TOKEN_RE, '[REDACTED]')
    .replace(BEARER_HEADER_RE, 'Bearer [REDACTED]')
    .replace(KEY_VALUE_SECRET_RE, (full, key, sep, value) => {
      if (!isSensitiveKey(String(key))) return full;
      const rawValue = String(value);
      if (ALREADY_REDACTED_VALUE_RE.test(rawValue)) return full;
      if (/^bearer\s+/i.test(rawValue)) return `${key}${sep}Bearer [REDACTED]`;
      return `${key}${sep}[REDACTED]`;
    });
}

/**
 * 物理锁死仅写入 `process.stderr` 的 MCP 诊断日志（严禁触碰 `process.stdout` JSON-RPC 帧流）。
 * @param {string} label
 * @param {unknown} [error]
 * @param {{ write?: (chunk: string) => unknown }} [stream]
 * @returns {void}
 */
export function logMcpStderr(label, error = undefined, stream = process.stderr) {
  const safeLabel = redactMcpLogText(label);
  const line = error === undefined
    ? `[miyoo-mcp] ${safeLabel}\n`
    : `[miyoo-mcp] ${safeLabel}: ${redactMcpLogText(formatErrorMessage(error))}\n`;
  stream.write?.(line);
}
