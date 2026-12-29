import path from 'node:path';
import { diagnoseMissingContainerTemplateVars } from './container.mjs';
import { deviceGeometry, resolveBoardDefaults } from './layout/devices.mjs';
import {
  ALLOWED_CANVAS_IDENTITY_KEYS,
  findRepoCredentials,
  hasRepoCredentialValue,
  isBasicAuthBase64,
  isRepoCredentialKey,
} from './validate-credentials.mjs';
import {
  overrideKeys,
  registerCanvasIds,
  validateAnnotationsAndChanges,
  validateCanvasEntitiesAndLayout,
  validateCanvasGroupsAndPages,
  validateCanvasServicesAndIdentities,
  validateOverridesSection,
  validateProfileSection,
  within,
} from './validate-rules.mjs';
import {
  DOCUMENT_NAMES,
  SCHEMA_VERSION,
  checkFields,
  checkStructure,
  effectiveEnum,
  issue,
  schemas,
  validateDocument,
} from './validate-schema.mjs';

export {
  ALLOWED_CANVAS_IDENTITY_KEYS,
  SCHEMA_VERSION,
  effectiveEnum,
  findRepoCredentials,
  hasRepoCredentialValue,
  isBasicAuthBase64,
  isRepoCredentialKey,
  validateDocument,
};

/**
 * @typedef {import('./schema-types.d.mts').CanvasDocument} CanvasDocument
 * @typedef {import('./schema-types.d.mts').OverridesDocument} OverridesDocument
 * @typedef {import('./schema-types.d.mts').DocumentSchemaMap} DocumentSchemaMap
 * @typedef {import('./validate-schema.mjs').IssueLevel} IssueLevel
 * @typedef {import('./validate-schema.mjs').ValidationIssue} ValidationIssue
 * @typedef {{
 *   issues: ValidationIssue[],
 *   report: (level: IssueLevel, at: string, code: string, message: string) => number,
 *   error: (at: string, code: string, message: string) => number,
 *   warning: (at: string, code: string, message: string) => number,
 *   tasks: Array<{ base: string, target: string, at: string }>,
 *   valid: Record<string, any>,
 *   services: Map<string, any>,
 *   origins: Set<string>,
 *   ids: Map<string, string>,
 *   identityIds: Set<string>,
 *   canvasServiceContainers: Map<string, any>,
 *   annotationIds: Set<string>,
 *   allowNonLoopback: boolean,
 *   imageBase: string,
 *   codeBase: string,
 *   realpath: ((p: string) => Promise<string>) | undefined,
 * }} ValidationContext
 */

/** @param {any} canvas @param {any} overrides */
export function applyOverrides(canvas, overrides) {
  if (!canvas.scenes || !overrides?.scenes) return canvas;
  return {
    ...canvas,
    scenes: canvas.scenes.map(/** @param {any} scene */ scene => {
      if (!Object.hasOwn(overrides.scenes, scene.id)) return scene;
      const change = overrides.scenes[scene.id];
      const selected = Object.fromEntries(overrideKeys.filter(key => Object.hasOwn(change, key)).map(key => [key, change[key]]));
      if (Object.hasOwn(selected, 'context')) selected.context = { ...scene.context, ...selected.context };
      return { ...scene, ...selected };
    }),
  };
}

/**
 * @param {Partial<Record<keyof DocumentSchemaMap, unknown>>} project
 * @param {'repo' | 'local'} origin
 * @param {ValidationContext} ctx
 */
function validateDocumentStructures(project, origin, ctx) {
  for (const name of DOCUMENT_NAMES) {
    if (project[name] === undefined && name !== 'canvas') continue;
    const at = '/' + name + '.json';
    if (origin === 'repo' && (name === 'profile' || name === 'overrides')) {
      ctx.error(at, 'PROFILE_IN_REPO', '本机配置不得从描述目录加载');
      continue;
    }
    const result = checkStructure(name, project[name], at);
    ctx.issues.push(...result.issues);
    if (!result.issues.length) {
      ctx.valid[name] = result.data;
      const document = name === 'overrides' ? { ...result.data, scenes: undefined } : result.data;
      checkFields(document, schemas[name], schemas[name], at, ctx.report);
    }
  }
}

/**
 * @param {Array<{ base: string, target: string, at: string }>} tasks
 * @param {((p: string) => Promise<string>) | undefined} realpath
 * @returns {Promise<ValidationIssue[]>}
 */
async function resolveFilesystemTasks(tasks, realpath) {
  const filesystemIssues = await Promise.all(tasks.map(async ({ base, target, at }) => {
    try {
      const basePath = await /** @type {(p: string) => Promise<string>} */ (realpath)(base);
      let candidate = target;
      while (candidate !== base) {
        try {
          const resolved = await /** @type {(p: string) => Promise<string>} */ (realpath)(candidate);
          if (!within(basePath, resolved) && (candidate === target || resolved !== basePath)) {
            return issue('error', at, 'PATH_ESCAPES_BASE', '实际文件路径越出基目录');
          }
          if (candidate === target) return undefined;
          break;
        } catch (/** @type {any} */ failure) {
          if (failure.code !== 'ENOENT' && failure.code !== 'ENOTDIR') throw failure;
          candidate = path.dirname(candidate);
        }
      }
      return issue('warning', at, 'PATH_MISSING', '路径尚无可解析的文件');
    } catch (/** @type {any} */ failure) {
      if (failure.code === 'ENOENT' || failure.code === 'ENOTDIR') {
        return issue('warning', at, 'PATH_MISSING', '路径尚无可解析的文件');
      }
      return issue('error', at, 'PATH_CHECK_FAILED', '无法验证实际文件路径');
    }
  }));
  return /** @type {ValidationIssue[]} */ (filesystemIssues.filter(Boolean));
}

/**
 * @param {Partial<Record<keyof DocumentSchemaMap, unknown>>} project
 * @param {{ origin?: 'repo' | 'local', allowNonLoopback?: boolean, profileDir?: string, descDir?: string, realpath?: (p: string) => Promise<string> }} [options]
 * @returns {Promise<ValidationIssue[]>}
 */
export async function validate(project, {
  origin = 'repo', allowNonLoopback = false, profileDir = '.', descDir = '.', realpath,
} = {}) {
  if (origin !== 'local' && origin !== 'repo') throw new TypeError('origin 必须是 local 或 repo');
  /** @type {ValidationIssue[]} */
  const issues = [];
  /** @type {(level: IssueLevel, at: string, code: string, message: string) => number} */
  const report = (level, at, code, message) => issues.push(issue(level, at, code, message));
  /** @type {ValidationContext} */
  const ctx = {
    issues,
    report,
    error: (at, code, message) => report('error', at, code, message),
    warning: (at, code, message) => report('warning', at, code, message),
    tasks: [],
    valid: {},
    services: new Map(),
    origins: new Set(),
    ids: new Map(),
    identityIds: new Set(),
    canvasServiceContainers: new Map(),
    annotationIds: new Set(),
    allowNonLoopback,
    imageBase: path.resolve(descDir),
    codeBase: '',
    realpath,
  };

  validateDocumentStructures(project, origin, ctx);
  const trustedProfileSupplied = origin === 'local' && project.profile !== undefined;
  validateProfileSection(ctx, trustedProfileSupplied, project);
  ctx.codeBase = path.resolve(profileDir, ctx.valid.profile?.codeRoot ?? '.');
  registerCanvasIds(ctx);
  if (ctx.valid.canvas) {
    validateCanvasServicesAndIdentities(ctx);
    validateCanvasGroupsAndPages(ctx);
    validateCanvasEntitiesAndLayout(ctx);
  }
  for (const hit of diagnoseMissingContainerTemplateVars(ctx.valid.canvas, ctx.valid.profile, ctx.valid.overrides, { deviceGeometry, resolveBoardDefaults, applyOverrides })) {
    ctx.warning(hit.path, hit.code, hit.message);
  }
  validateAnnotationsAndChanges(ctx);
  validateOverridesSection(ctx);
  return issues.concat(await resolveFilesystemTasks(ctx.tasks, realpath));
}
