import { GATE_NAMES } from './arena';
import type { ArenaDefinition, GateName, WaveDefinition } from './arena';

/**
 * Validates an authored Arena, the way `parseRegion` validates a region.
 *
 * Content is data (PLAN §20) and data from a file is not to be trusted just
 * because a developer wrote it. The failures worth catching here are the quiet
 * ones — a wave that names a gate the arena has no spawn points for, or asks for
 * zero enemies, both of which produce a wave that simply never ends and looks
 * like a bug in the state machine rather than a typo in a JSON file.
 *
 * Deliberately small. This is the schema this one Arena needs, not an encounter
 * language: PLAN §7 says not to design a universal format before the second and
 * third case exist, and there is exactly one Arena.
 */

export class ArenaParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArenaParseError';
  }
}

function fail(message: string): never {
  throw new ArenaParseError(message);
}

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    fail(`${what} must be a non-empty string`);
  }
  return value;
}

function asSeconds(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    fail(`${what} must be a number of seconds, zero or more`);
  }
  return value;
}

function asPositiveInteger(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    fail(`${what} must be a whole number of at least 1`);
  }
  return value;
}

function asArray(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) {
    fail(`${what} must be an array`);
  }
  return value;
}

function parseGates(value: unknown, what: string): GateName[] {
  const raw = asArray(value, what);
  if (raw.length === 0) {
    fail(`${what} must name at least one gate`);
  }

  return raw.map((entry, index) => {
    const name = asString(entry, `${what}[${index}]`);
    if (!GATE_NAMES.includes(name as GateName)) {
      fail(`${what}[${index}] is not a gate: ${name} (expected ${GATE_NAMES.join(', ')})`);
    }
    return name as GateName;
  });
}

function parseWave(raw: unknown, index: number): WaveDefinition {
  const what = `waves[${index}]`;
  const record = asRecord(raw, what);

  const enemyCount = asPositiveInteger(record['enemyCount'], `${what}.enemyCount`);
  const gates = parseGates(record['gates'], `${what}.gates`);
  const spawnIntervalSeconds = asSeconds(
    record['spawnIntervalSeconds'],
    `${what}.spawnIntervalSeconds`,
  );

  // `null` and a missing key both mean "no cap", because a wave that simply does
  // not need one should not have to say so.
  const rawMax = record['maxConcurrent'];
  const maxConcurrent =
    rawMax === undefined || rawMax === null
      ? null
      : asPositiveInteger(rawMax, `${what}.maxConcurrent`);

  return { enemyCount, gates, spawnIntervalSeconds, maxConcurrent };
}

export function parseArena(raw: unknown): ArenaDefinition {
  const record = asRecord(raw, 'arena');

  const schemaVersion = record['schemaVersion'];
  if (schemaVersion !== 1) {
    fail(`unsupported arena schemaVersion ${String(schemaVersion)} (this build understands 1)`);
  }

  const waves = asArray(record['waves'], 'waves').map(parseWave);
  if (waves.length === 0) {
    fail('an arena needs at least one wave');
  }

  return {
    id: asString(record['id'], 'id'),
    preparationSeconds: asSeconds(record['preparationSeconds'], 'preparationSeconds'),
    betweenWavesSeconds: asSeconds(record['betweenWavesSeconds'], 'betweenWavesSeconds'),
    defeatPauseSeconds: asSeconds(record['defeatPauseSeconds'], 'defeatPauseSeconds'),
    waves,
  };
}
