import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SCHEMA_NAMES = Object.freeze(['profile', 'canvas', 'layout', 'annotations', 'overrides', 'changes']);

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const defaultSchemaDir = path.join(defaultRoot, 'packages/schema/schema');
const defaultOutputFile = path.join(defaultRoot, 'packages/schema/src/schema-types.d.mts');

const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function toPascalCase(name) {
  return String(name)
    .replace(/[-_]+([a-zA-Z0-9])/g, (_, ch) => ch.toUpperCase())
    .replace(/^[a-z]/, ch => ch.toUpperCase());
}

function formatLiteral(value) {
  if (typeof value === 'string') {
    return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  }
  return JSON.stringify(value);
}

function formatPropKey(key) {
  return IDENTIFIER_RE.test(key) ? key : formatLiteral(key);
}

function isSimpleTypeExpr(expr) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*(\[\])?$/.test(expr);
}

function isNotFallbackBranch(branch) {
  if (!branch || typeof branch !== 'object') return false;
  if (branch.not && !branch.properties && !branch.type && !branch.const && !branch.enum && !branch.$ref) {
    return true;
  }
  if (branch.type === 'object' && branch.properties && typeof branch.properties === 'object') {
    const entries = Object.entries(branch.properties);
    if (entries.length > 0 && entries.every(([, prop]) => prop && typeof prop === 'object' && 'not' in prop && Object.keys(prop).length === 1)) {
      return true;
    }
  }
  return false;
}

function isConstraintOnlyBranch(branch) {
  if (!branch || typeof branch !== 'object') return false;
  const typeKeys = ['type', 'properties', '$ref', 'const', 'enum', 'oneOf', 'anyOf', 'items', 'additionalProperties'];
  return !typeKeys.some(key => key in branch);
}

function collectDefs(schemasByName) {
  const urnToName = new Map();
  const rawDefsByKey = new Map();
  const defNameMap = new Map();

  for (const name of SCHEMA_NAMES) {
    const schema = schemasByName[name];
    if (schema.$id) urnToName.set(schema.$id, name);
  }

  for (const name of SCHEMA_NAMES) {
    const defs = schemasByName[name].$defs ?? {};
    for (const [defKey, defSchema] of Object.entries(defs)) {
      const pascal = toPascalCase(defKey);
      const serialized = JSON.stringify(defSchema);
      const existing = rawDefsByKey.get(pascal);
      if (!existing) {
        rawDefsByKey.set(pascal, { exportedName: pascal, schemaName: name, defKey, defSchema, serialized });
        defNameMap.set(`${name}#${defKey}`, pascal);
      } else if (existing.serialized === serialized) {
        defNameMap.set(`${name}#${defKey}`, existing.exportedName);
      } else {
        const scoped = `${toPascalCase(name)}${pascal}`;
        rawDefsByKey.set(scoped, { exportedName: scoped, schemaName: name, defKey, defSchema, serialized });
        defNameMap.set(`${name}#${defKey}`, scoped);
      }
    }
  }

  return { urnToName, defEntries: [...rawDefsByKey.values()], defNameMap };
}

function resolveRef(ref, currentSchemaName, ctx) {
  const [urnPart, fragment = ''] = ref.split('#');
  const targetSchemaName = urnPart ? (ctx.urnToName.get(urnPart) ?? urnPart.split(':').at(-1)) : currentSchemaName;
  const match = /^\/\$defs\/([^/]+)$/.exec(fragment);
  if (!match) return 'unknown';
  return ctx.defNameMap.get(`${targetSchemaName}#${match[1]}`) ?? toPascalCase(match[1]);
}

function renderObjectBody(schema, currentSchemaName, ctx, indent) {
  const props = schema.properties ?? {};
  const requiredSet = new Set(Array.isArray(schema.required) ? schema.required : []);
  const entries = Object.entries(props);
  const pad = ' '.repeat(indent + 2);
  const closePad = ' '.repeat(indent);
  const lines = [];

  for (const [key, propSchema] of entries) {
    const optional = requiredSet.has(key) ? '' : '?';
    const propType = renderSchema(propSchema, currentSchemaName, ctx, indent + 2);
    lines.push(`${pad}${formatPropKey(key)}${optional}: ${propType};`);
  }

  if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
    const valueType = renderSchema(schema.additionalProperties, currentSchemaName, ctx, indent + 2);
    if (entries.length === 0) {
      return `Record<string, ${valueType}>`;
    }
    lines.push(`${pad}[key: string]: unknown;`);
  }

  if (lines.length === 0) {
    return schema.additionalProperties === false ? 'Record<string, never>' : 'Record<string, unknown>';
  }

  return `{\n${lines.join('\n')}\n${closePad}}`;
}

function mergeObjectBranch(parent, branch) {
  const mergedProperties = {
    ...(parent.properties ?? {}),
    ...(branch.properties ?? {}),
  };
  const mergedRequired = [...new Set([
    ...(Array.isArray(parent.required) ? parent.required : []),
    ...(Array.isArray(branch.required) ? branch.required : []),
  ])];
  const merged = {
    ...branch,
    type: 'object',
    properties: mergedProperties,
  };
  if (mergedRequired.length > 0) merged.required = mergedRequired;
  if (merged.additionalProperties === undefined && parent.additionalProperties !== undefined) {
    merged.additionalProperties = parent.additionalProperties;
  }
  return merged;
}

function renderUnion(branches, parent, currentSchemaName, ctx, indent) {
  const filtered = branches.filter(branch => !isNotFallbackBranch(branch));
  if (filtered.length === 0) return 'unknown';

  const hasParentObject = Boolean(parent.properties || parent.required);
  const rendered = filtered.map(branch => {
    const effective = hasParentObject && (branch.type === 'object' || branch.properties)
      ? mergeObjectBranch(parent, branch)
      : branch;
    return renderSchema(effective, currentSchemaName, ctx, indent);
  });

  const unique = [...new Set(rendered)];
  return unique.join(' | ');
}

function renderSchema(schema, currentSchemaName, ctx, indent = 0) {
  if (!schema || typeof schema !== 'object') return 'unknown';
  if (schema.$ref) return resolveRef(schema.$ref, currentSchemaName, ctx);
  if ('const' in schema) return formatLiteral(schema.const);
  if (Array.isArray(schema.enum)) {
    return schema.enum.map(formatLiteral).join(' | ');
  }
  if (Array.isArray(schema.oneOf)) {
    return renderUnion(schema.oneOf, schema, currentSchemaName, ctx, indent);
  }
  if (Array.isArray(schema.anyOf)) {
    const nonConstraint = schema.anyOf.filter(branch => !isConstraintOnlyBranch(branch));
    if (nonConstraint.length > 0) {
      return renderUnion(nonConstraint, schema, currentSchemaName, ctx, indent);
    }
  }
  if (Array.isArray(schema.type)) {
    return schema.type.map(t => renderSchema({ ...schema, type: t }, currentSchemaName, ctx, indent)).join(' | ');
  }

  switch (schema.type) {
    case 'string':
      return 'string';
    case 'number':
    case 'integer':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array': {
      if (!schema.items) return 'unknown[]';
      const itemType = renderSchema(schema.items, currentSchemaName, ctx, indent);
      return isSimpleTypeExpr(itemType) ? `${itemType}[]` : `Array<${itemType}>`;
    }
    case 'object':
      return renderObjectBody(schema, currentSchemaName, ctx, indent);
    default:
      if (schema.properties || schema.additionalProperties) {
        return renderObjectBody({ ...schema, type: 'object' }, currentSchemaName, ctx, indent);
      }
      return 'unknown';
  }
}

function renderDeclaration(exportedName, schema, currentSchemaName, ctx) {
  const isPureInterface = schema.type === 'object'
    && !schema.oneOf
    && !(Array.isArray(schema.anyOf) && schema.anyOf.some(branch => !isConstraintOnlyBranch(branch)))
    && schema.properties
    && Object.keys(schema.properties).length > 0;

  if (isPureInterface) {
    const body = renderObjectBody(schema, currentSchemaName, ctx, 0);
    return `export interface ${exportedName} ${body}`;
  }
  const typeExpr = renderSchema(schema, currentSchemaName, ctx, 0);
  return `export type ${exportedName} = ${typeExpr};`;
}

export function generateSchemaTypes(schemaDir = defaultSchemaDir) {
  const schemasByName = {};
  for (const name of SCHEMA_NAMES) {
    const file = path.join(schemaDir, `${name}.schema.json`);
    schemasByName[name] = JSON.parse(readFileSync(file, 'utf8'));
  }

  const ctx = collectDefs(schemasByName);
  const blocks = [
    '// 自动生成文件，请勿手动编辑。源目录：packages/schema/schema/*.schema.json',
    '// 更新命令：npm run generate:types',
    '',
  ];

  for (const entry of ctx.defEntries) {
    blocks.push(renderDeclaration(entry.exportedName, entry.defSchema, entry.schemaName, ctx));
    blocks.push('');
  }

  for (const name of SCHEMA_NAMES) {
    const docTypeName = `${toPascalCase(name)}Document`;
    blocks.push(renderDeclaration(docTypeName, schemasByName[name], name, ctx));
    blocks.push('');
  }

  blocks.push('export interface DocumentSchemaMap {');
  for (const name of SCHEMA_NAMES) {
    blocks.push(`  ${name}: ${toPascalCase(name)}Document;`);
  }
  blocks.push('}');
  blocks.push('');
  blocks.push('export type DocumentName = keyof DocumentSchemaMap;');
  blocks.push('');

  return blocks.join('\n');
}

export function checkSchemaTypes({ schemaDir = defaultSchemaDir, outputFile = defaultOutputFile } = {}) {
  const generated = generateSchemaTypes(schemaDir);
  let current = null;
  try {
    current = readFileSync(outputFile, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { ok: current === generated, generated, current };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const writeMode = args.includes('--write');
  const schemaDirFlagIdx = args.indexOf('--schema-dir');
  const outFlagIdx = args.indexOf('--out');
  const schemaDir = schemaDirFlagIdx >= 0 && args[schemaDirFlagIdx + 1]
    ? path.resolve(args[schemaDirFlagIdx + 1])
    : defaultSchemaDir;
  const outputFile = outFlagIdx >= 0 && args[outFlagIdx + 1]
    ? path.resolve(args[outFlagIdx + 1])
    : defaultOutputFile;

  if (writeMode) {
    const generated = generateSchemaTypes(schemaDir);
    writeFileSync(outputFile, generated, 'utf8');
    console.log(`已生成 ${path.relative(defaultRoot, outputFile) || outputFile}`);
  } else {
    const { ok } = checkSchemaTypes({ schemaDir, outputFile });
    if (!ok) {
      console.error('packages/schema/src/schema-types.d.mts 与 JSON Schema 不一致（检测到漂移），请运行 npm run generate:types');
      process.exitCode = 1;
    } else {
      console.log('实测 JSON Schema 类型声明同步检查通过');
    }
  }
}
