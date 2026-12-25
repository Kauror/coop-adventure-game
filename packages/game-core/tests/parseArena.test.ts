import { describe, expect, it } from 'vitest';

import { ArenaParseError, parseArena } from '../src/parseArena';

/**
 * Validating an authored Arena.
 *
 * The failures worth catching are the quiet ones. A wave asking for zero
 * enemies, or naming a gate that does not exist, produces a wave that simply
 * never ends — which looks exactly like a bug in the state machine and is
 * actually a typo in a JSON file.
 */
function arena(overrides: Record<string, unknown> = {}): unknown {
  return {
    schemaVersion: 1,
    id: 'test',
    preparationSeconds: 5,
    betweenWavesSeconds: 8,
    defeatPauseSeconds: 2.5,
    waves: [{ enemyCount: 3, gates: ['north'], spawnIntervalSeconds: 2, maxConcurrent: null }],
    ...overrides,
  };
}

describe('parseArena', () => {
  it('accepts a well-formed arena', () => {
    const parsed = parseArena(arena());
    expect(parsed.id).toBe('test');
    expect(parsed.waves).toHaveLength(1);
    expect(parsed.waves[0]?.maxConcurrent).toBeNull();
  });

  it('treats a missing cap as no cap, so a wave need not say so', () => {
    const parsed = parseArena(
      arena({ waves: [{ enemyCount: 2, gates: ['north'], spawnIntervalSeconds: 1 }] }),
    );
    expect(parsed.waves[0]?.maxConcurrent).toBeNull();
  });

  it('rejects a wave that would never end', () => {
    // Zero enemies can never be defeated, so the wave waits forever.
    expect(() =>
      parseArena(arena({ waves: [{ enemyCount: 0, gates: ['north'], spawnIntervalSeconds: 1 }] })),
    ).toThrow(ArenaParseError);
  });

  it('rejects a gate that is not a gate', () => {
    expect(() =>
      parseArena(
        arena({ waves: [{ enemyCount: 1, gates: ['northeast'], spawnIntervalSeconds: 1 }] }),
      ),
    ).toThrow(/not a gate/);
  });

  it('rejects a wave with no gate to come from', () => {
    expect(() =>
      parseArena(arena({ waves: [{ enemyCount: 1, gates: [], spawnIntervalSeconds: 1 }] })),
    ).toThrow(ArenaParseError);
  });

  it('rejects an arena with no waves', () => {
    expect(() => parseArena(arena({ waves: [] }))).toThrow(ArenaParseError);
  });

  it('rejects a schema version this build does not understand', () => {
    expect(() => parseArena(arena({ schemaVersion: 2 }))).toThrow(/schemaVersion/);
  });

  it('rejects negative timings rather than racing through the arena', () => {
    expect(() => parseArena(arena({ preparationSeconds: -1 }))).toThrow(ArenaParseError);
  });

  it('rejects a fractional enemy count', () => {
    expect(() =>
      parseArena(
        arena({ waves: [{ enemyCount: 2.5, gates: ['north'], spawnIntervalSeconds: 1 }] }),
      ),
    ).toThrow(ArenaParseError);
  });
});
