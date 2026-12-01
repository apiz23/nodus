import { NodusError } from '../domain/errors.js';
import { isUuidV4 } from '../domain/ids.js';
import type { RelationPropertyConfiguration } from './relation-contract.js';
import { parseFormula } from './formula-engine.js';
import type { FormulaType } from './formula-contract.js';

export const DATABASE_FORMAT = 'nodus-database';
export const DATABASE_FORMAT_VERSION = 3;

export const PROPERTY_TYPES = ['text', 'number', 'checkbox', 'date', 'select', 'multi-select', 'relation', 'rollup', 'formula'] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export interface SelectOption {
  id: string;
  name: string;
}

export interface AutoIdConfiguration {
  prefix: string;
  padLength?: number;
}

export interface Property {
  id: string;
  name: string;
  type: PropertyType;
  options?: SelectOption[];
  autoId?: AutoIdConfiguration;
  relation?: RelationPropertyConfiguration;
  rollup?: { relationPropertyId: string; operation: RollupOperation; targetPropertyId?: string; condition?: { propertyId: string; value: string | number | boolean } };
  formula?: { expression: string; resultType?: FormulaType };
}
export const ROLLUP_OPERATIONS = ['count', 'count-non-empty', 'sum', 'average', 'minimum', 'maximum', 'conditional-count', 'completed-task-count', 'completion-percentage'] as const;
export type RollupOperation = typeof ROLLUP_OPERATIONS[number];
export function isDerivedProperty(property: Property): boolean { return property.type === 'rollup' || property.type === 'formula' || !!property.relation?.reversePropertyId; }
export function databaseVersion(database: DatabaseDefinition): number { return database.properties.some((p) => p.type === 'formula') ? 3 : database.properties.some((p) => p.type === 'relation' || p.type === 'rollup') ? 2 : 1; }

export interface DatabaseDefinition {
  id: string;
  name: string;
  properties: Property[];
}

const ENVELOPE_KEYS = ['format', 'version', 'id', 'name', 'properties'];
const PROPERTY_KEYS = ['id', 'name', 'type', 'options', 'autoId', 'relation', 'rollup', 'formula'];
const OPTION_KEYS = ['id', 'name'];

export function parseDatabase(json: string): DatabaseDefinition {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch (error) {
    throw invalidDatabase(`Database file is not valid JSON: ${(error as Error).message}`);
  }
  if (!isPlainObject(data)) throw invalidDatabase('Database definition must be a JSON object');
  if (data.format !== DATABASE_FORMAT) throw invalidDatabase(`format must be "${DATABASE_FORMAT}"`);

  const version = data.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new NodusError('INVALID_FIELD', 'Database version must be a positive integer');
  }
  if (version > DATABASE_FORMAT_VERSION) {
    throw new NodusError(
      'UNSUPPORTED_VERSION',
      `Database format version ${version} is newer than supported version ${DATABASE_FORMAT_VERSION}; upgrade Nodus to read it`,
    );
  }

  rejectUnknownKeys(data, ENVELOPE_KEYS, 'database');
  const id = requireUuid(data.id, 'database id');
  const name = requireName(data.name, 'database name');
  if (!Array.isArray(data.properties)) throw invalidDatabase('properties must be an array');

  const properties = data.properties.map((property, index) => parseProperty(property, index, version));
  assertUnique(
    properties.map((property) => property.id),
    'property id',
  );
  assertUnique(
    properties.map((property) => caseInsensitiveName(property.name)),
    'property name',
  );

  return { id, name, properties };
}

export function serializeDatabase(database: DatabaseDefinition): string {
  const envelope = {
    format: DATABASE_FORMAT,
    version: databaseVersion(database),
    id: database.id,
    name: database.name,
    properties: database.properties.map((property) => ({
      id: property.id,
      name: property.name,
      type: property.type,
      ...(property.options === undefined ? {} : { options: property.options }),
      ...(property.autoId === undefined ? {} : { autoId: property.autoId }),
      ...(property.relation === undefined ? {} : { relation: property.relation }),
      ...(property.rollup === undefined ? {} : { rollup: property.rollup }),
      ...(property.formula === undefined ? {} : { formula: { expression: property.formula.expression } }),
    })),
  };
  const json = `${JSON.stringify(envelope, null, 2)}\n`;
  parseDatabase(json);
  return json;
}

function parseProperty(value: unknown, index: number, version: number): Property {
  const where = `properties[${index}]`;
  if (!isPlainObject(value)) throw invalidDatabase(`${where} must be an object`);
  rejectUnknownKeys(value, PROPERTY_KEYS, where);

  const id = requireUuid(value.id, `${where} id`);
  const name = requireName(value.name, `${where} name`);
  const type = value.type;
  if (!isPropertyType(type)) {
    throw invalidDatabase(`Unsupported property type "${String(type)}" on property "${name}"`);
  }
  if ((type === 'relation' || type === 'rollup') && version < 2) throw invalidDatabase('Relations and rollups require database version 2');
  if (type === 'formula' && version < 3) throw invalidDatabase('Formula properties require database version 3');
  if (type !== 'relation' && value.relation !== undefined) throw invalidDatabase('relation configuration requires a relation property');
  if (type !== 'rollup' && value.rollup !== undefined) throw invalidDatabase('rollup configuration requires a rollup property');
  if (type !== 'formula' && value.formula !== undefined) throw invalidDatabase('formula configuration requires a formula property');
  if (type !== 'text' && value.autoId !== undefined) throw invalidDatabase('autoId configuration requires a text property');
  if (type === 'formula') {
    if (value.options !== undefined || value.relation !== undefined || value.rollup !== undefined || !isPlainObject(value.formula)) throw invalidDatabase('Formula property requires formula configuration only');
    rejectUnknownKeys(value.formula, ['expression'], 'formula');
    if (typeof value.formula.expression !== 'string' || !value.formula.expression.trim()) throw invalidDatabase('Formula expression must be a non-empty string');
    const parsed = parseFormula(value.formula.expression);
    if (!parsed.ok) throw invalidDatabase(`Invalid formula expression: ${parsed.diagnostics[0]?.message ?? 'syntax error'}`);
    return { id, name, type, formula: { expression: value.formula.expression } };
  }
  if (type === 'relation') {
    if (value.options !== undefined || !isPlainObject(value.relation)) throw invalidDatabase('Relation requires relation configuration and no options');
    const config = value.relation;
    rejectUnknownKeys(config, ['databaseId', 'cardinality', 'reversePropertyId'], 'relation');
    const databaseId = requireUuid(config.databaseId, 'relation databaseId');
    if (config.cardinality !== 'one' && config.cardinality !== 'many') throw invalidDatabase('Relation cardinality must be one or many');
    const reversePropertyId = config.reversePropertyId === undefined ? undefined : requireUuid(config.reversePropertyId, 'reversePropertyId');
    if (reversePropertyId && config.cardinality !== 'many') throw invalidDatabase('Reverse relations must have many cardinality');
    return { id, name, type, relation: { databaseId, cardinality: config.cardinality, ...(reversePropertyId ? { reversePropertyId } : {}) } };
  }
  if (type === 'rollup') {
    if (value.options !== undefined || !isPlainObject(value.rollup)) throw invalidDatabase('Rollup requires rollup configuration and no options');
    const config = value.rollup;
    rejectUnknownKeys(config, ['relationPropertyId', 'operation', 'targetPropertyId', 'condition'], 'rollup');
    if (!(ROLLUP_OPERATIONS as readonly unknown[]).includes(config.operation)) throw invalidDatabase('Unsupported rollup operation');
    const relationPropertyId = requireUuid(config.relationPropertyId, 'relationPropertyId');
    const operation = config.operation as RollupOperation;
    const targetPropertyId = config.targetPropertyId === undefined ? undefined : requireUuid(config.targetPropertyId, 'targetPropertyId');
    const requiresTarget = ['count-non-empty', 'sum', 'average', 'minimum', 'maximum', 'completed-task-count', 'completion-percentage'].includes(operation);
    if (requiresTarget !== !!targetPropertyId) throw invalidDatabase('This rollup operation requires a target property; count does not');
    let condition: NonNullable<Property['rollup']>['condition'];
    if (operation === 'conditional-count') {
      if (!isPlainObject(config.condition)) throw invalidDatabase('Conditional count requires a condition');
      rejectUnknownKeys(config.condition, ['propertyId', 'value'], 'condition');
      const value = config.condition.value;
      if (!['string', 'number', 'boolean'].includes(typeof value) || (typeof value === 'number' && !Number.isFinite(value))) throw invalidDatabase('Condition value must be a finite scalar');
      condition = { propertyId: requireUuid(config.condition.propertyId, 'condition propertyId'), value: value as string | number | boolean };
    } else if (config.condition !== undefined) throw invalidDatabase('Only conditional count accepts a condition');
    return { id, name, type, rollup: { relationPropertyId, operation, ...(targetPropertyId ? { targetPropertyId } : {}), ...(condition ? { condition } : {}) } };
  }

  if (type === 'select' || type === 'multi-select') {
    if (!Array.isArray(value.options)) throw invalidDatabase(`Property "${name}" of type ${type} requires options`);
    const options = value.options.map((option, optionIndex) => parseOption(option, name, optionIndex));
    assertUnique(
      options.map((option) => option.id),
      `option id in property "${name}"`,
    );
    assertUnique(
      options.map((option) => normalizeName(option.name)),
      `option name in property "${name}"`,
    );
    return { id, name, type, options };
  }

  if (value.options !== undefined) throw invalidDatabase(`Property "${name}" of type ${type} cannot have options`);
  if (type === 'text' && value.autoId !== undefined) {
    if (!isPlainObject(value.autoId)) throw invalidDatabase('autoId configuration must be an object');
    rejectUnknownKeys(value.autoId, ['prefix', 'padLength'], 'autoId');
    if (typeof value.autoId.prefix !== 'string' || value.autoId.prefix.trim() === '' || value.autoId.prefix.length > 24) {
      throw invalidDatabase('autoId.prefix must be a non-empty string up to 24 characters');
    }
    const padLength = value.autoId.padLength;
    if (padLength !== undefined && (typeof padLength !== 'number' || !Number.isInteger(padLength) || padLength < 1 || padLength > 8)) {
      throw invalidDatabase('autoId.padLength must be an integer from 1 to 8');
    }
    return {
      id,
      name,
      type,
      autoId: {
        prefix: value.autoId.prefix,
        ...(padLength === undefined ? {} : { padLength }),
      },
    };
  }
  return { id, name, type };
}

function parseOption(value: unknown, propertyName: string, index: number): SelectOption {
  const where = `option ${index} of property "${propertyName}"`;
  if (!isPlainObject(value)) throw invalidDatabase(`${where} must be an object`);
  rejectUnknownKeys(value, OPTION_KEYS, where);
  return {
    id: requireUuid(value.id, `${where} id`),
    name: requireName(value.name, `${where} name`),
  };
}

function isPropertyType(value: unknown): value is PropertyType {
  return typeof value === 'string' && (PROPERTY_TYPES as readonly string[]).includes(value);
}

function requireUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !isUuidV4(value)) {
    throw invalidDatabase(`${label} must be a lowercase UUID v4`);
  }
  return value;
}

function requireName(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.trim() !== value) {
    throw invalidDatabase(`${label} must be a non-empty string without leading or trailing whitespace`);
  }
  return value;
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: readonly string[], where: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw invalidDatabase(`Unknown key "${key}" in ${where}`);
  }
}

function assertUnique(values: readonly string[], label: string): void {
  if (new Set(values).size !== values.length) throw invalidDatabase(`Duplicate ${label}`);
}

function normalizeName(name: string): string {
  return name.normalize('NFC');
}

function caseInsensitiveName(name: string): string {
  return normalizeName(name).toLowerCase();
}

function invalidDatabase(message: string): NodusError {
  return new NodusError('INVALID_DATABASE', message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
