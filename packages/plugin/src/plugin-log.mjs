// @ts-check
import { formatErrorMessage } from '@miyoo/schema/errors';
import { CORE_JWT_RE, CORE_KNOWN_TOKEN_RE, CORE_URL_USERINFO_RE } from '@miyoo/schema/redaction';

const GLOBAL_URL_USERINFO_RE = new RegExp(CORE_URL_USERINFO_RE.source, 'gi');
const GLOBAL_KNOWN_TOKEN_RE = new RegExp(CORE_KNOWN_TOKEN_RE.source, 'g');
const GLOBAL_JWT_RE = new RegExp(CORE_JWT_RE.source, 'g');

/**
 * 脱敏插件日志文本，避免在错误诊断中泄漏 URL 凭据、JWT 或已知 Token。
 * @param {string} text
 * @returns {string}
 */
export function redactPluginText(text) {
  return String(text ?? '')
    .replace(GLOBAL_URL_USERINFO_RE, (match) => match.replace(/:\/\/[^/\s@]+:[^/\s@]+@/, '://***:***@'))
    .replace(GLOBAL_KNOWN_TOKEN_RE, '[REDACTED]')
    .replace(GLOBAL_JWT_RE, '[REDACTED_JWT]');
}

/**
 * 输出带 `[miyoo-plugin]` 前缀且经过敏感信息脱敏的插件错误日志。
 * @param {string} label
 * @param {unknown} error
 * @returns {void}
 */
export function logPluginError(label, error) {
  const safeMessage = redactPluginText(formatErrorMessage(error));
  console.error(`[miyoo-plugin] ${label}: ${safeMessage}`);
}
