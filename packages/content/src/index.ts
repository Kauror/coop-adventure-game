import waveArenaDefinition from '../arenas/wave-arena.json';
import testArena from '../regions/test-arena.json';
import waveArena from '../regions/wave-arena.json';

/**
 * Authored regions, exported as raw data.
 *
 * This package deliberately contains no logic and no types of its own: content
 * is data, and validating it is game-core's job (`parseRegion`). Exporting the
 * JSON as `unknown` keeps that boundary honest — a consumer cannot skip
 * validation by leaning on an inferred shape.
 */
export const regions: Readonly<Record<string, unknown>> = {
  'test-arena': testArena,
  'wave-arena': waveArena,
};

/**
 * Authored arenas — the wave/encounter side of a region.
 *
 * Separate from `regions` because they answer a different question. A region is
 * a *place*: where the walls are, where a body can stand. An arena is what
 * *happens* there: how many enemies, from which gates, how fast. Keeping them
 * apart is what lets a wave be retuned without touching geometry, and the
 * Training Grounds reuse this arena's shape later without inheriting its waves.
 */
export const arenas: Readonly<Record<string, unknown>> = {
  'wave-arena': waveArenaDefinition,
};

export const TEST_ARENA_ID = 'test-arena';
export const WAVE_ARENA_ID = 'wave-arena';
