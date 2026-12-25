import { WAVE_ARENA_ID, arenas, regions } from '@adventure/content';
import {
  GATE_NAMES,
  isWalkableTile,
  parseArena,
  parseRegion,
  regionSizeMetres,
  spawnPoint,
  tileCentreToWorld,
} from '@adventure/game-core';
import type { GateName } from '@adventure/game-core';
import { describe, expect, it } from 'vitest';

import { et } from '../src/i18n/et';

/**
 * The shipped Wave Arena — the region and the encounter together.
 *
 * These are the checks neither validator can make on its own. `parseRegion`
 * knows where the walls are and nothing about waves; `parseArena` knows a wave
 * names the north gate and nothing about whether a north gate exists. A wave
 * pointing at a gate with no spawn points would parse perfectly and then simply
 * never spawn anything, which reads as a broken state machine.
 */
const region = parseRegion(regions[WAVE_ARENA_ID]);
const arena = parseArena(arenas[WAVE_ARENA_ID]);

function slotsFor(gate: GateName) {
  return region.objects.filter((object) => object.type === 'enemy-spawn' && object.gate === gate);
}

describe('the Wave Arena region', () => {
  it('is the large arena the encounter needs', () => {
    expect(regionSizeMetres(region)).toEqual({ width: 36, depth: 28 });
  });

  it('is sealed on every edge, so nothing walks out of the world', () => {
    for (let col = 0; col < region.width; col += 1) {
      expect(isWalkableTile(region, col, 0)).toBe(false);
      expect(isWalkableTile(region, col, region.height - 1)).toBe(false);
    }
    for (let row = 0; row < region.height; row += 1) {
      expect(isWalkableTile(region, 0, row)).toBe(false);
      expect(isWalkableTile(region, region.width - 1, row)).toBe(false);
    }
  });

  it('keeps the whole floor open, because nothing here can path around a wall', () => {
    /*
     * The deliberate constraint of this blockout. The enemy walks straight at
     * the player and there is no navmesh and no A*, so a solid obstacle in the
     * middle of the floor is somewhere an enemy can wedge itself. Every prop is
     * scenery; only the perimeter blocks.
     */
    let blockedInside = 0;
    for (let row = 1; row < region.height - 1; row += 1) {
      for (let col = 1; col < region.width - 1; col += 1) {
        if (!isWalkableTile(region, col, row)) {
          blockedInside += 1;
        }
      }
    }
    expect(blockedInside).toBe(0);
  });

  it('starts the player inside the arena', () => {
    const start = spawnPoint(region, 'player-spawn');
    expect(start).toBeDefined();
    expect(start!.x).toBeGreaterThan(1);
    expect(start!.x).toBeLessThan(35);
    expect(start!.z).toBeGreaterThan(1);
    expect(start!.z).toBeLessThan(27);
  });

  it('has a landmark at the centre to orient by', () => {
    const landmark = region.objects.find((object) => object.id === 'landmark-brazier');
    expect(landmark?.type).toBe('prop');

    // Within a tile of the middle. An even grid has no tile *at* its centre —
    // 36 wide means tile centres land on 17.5 and 18.5, never on 18.
    const at = tileCentreToWorld(region, landmark!.tile.col, landmark!.tile.row);
    expect(Math.abs(at.x - 18)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(at.z - 14)).toBeLessThanOrEqual(0.5);
  });

  it('dresses the floor with a handful of props, not a scene', () => {
    const props = region.objects.filter((object) => object.type === 'prop');
    // Four gate arches, the landmark, and a few ruins. Greybox, not art.
    expect(props.length).toBeGreaterThanOrEqual(8);
    expect(props.length).toBeLessThanOrEqual(14);
  });
});

describe('the four spawn gates', () => {
  it('exist, all four of them', () => {
    for (const gate of GATE_NAMES) {
      expect(slotsFor(gate).length, gate).toBeGreaterThan(0);
    }
  });

  it('each offer several slots, so arrivals do not stack on one stone', () => {
    for (const gate of GATE_NAMES) {
      expect(slotsFor(gate).length, gate).toBeGreaterThanOrEqual(3);
    }
  });

  it('put every slot on ground an enemy can stand on', () => {
    for (const gate of GATE_NAMES) {
      for (const slot of slotsFor(gate)) {
        expect(isWalkableTile(region, slot.tile.col, slot.tile.row), slot.id).toBe(true);
      }
    }
  });

  it('places each gate on the side it is named after', () => {
    // rows[0] is north (ADR 0002), so north is high z and south is low.
    const centre = (gate: GateName) => {
      const points = slotsFor(gate).map((s) => tileCentreToWorld(region, s.tile.col, s.tile.row));
      return {
        x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
        z: points.reduce((sum, p) => sum + p.z, 0) / points.length,
      };
    };

    expect(centre('north').z).toBeGreaterThan(20);
    expect(centre('south').z).toBeLessThan(8);
    expect(centre('east').x).toBeGreaterThan(28);
    expect(centre('west').x).toBeLessThan(8);
  });
});

describe('the shipped encounter', () => {
  it('runs five waves', () => {
    expect(arena.waves).toHaveLength(5);
  });

  it('only sends enemies from gates this region actually has', () => {
    // The cross-check: `parseArena` cannot know which gates were authored.
    for (const [index, wave] of arena.waves.entries()) {
      for (const gate of wave.gates) {
        expect(slotsFor(gate).length, `wave ${index + 1} uses ${gate}`).toBeGreaterThan(0);
      }
    }
  });

  it('grows in pressure across the five waves', () => {
    const counts = arena.waves.map((wave) => wave.enemyCount);
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
    expect(counts[0]).toBeLessThan(counts[4]!);

    // And reinforcements arrive faster, which is the other half of the ramp.
    expect(arena.waves[4]!.spawnIntervalSeconds).toBeLessThan(arena.waves[0]!.spawnIntervalSeconds);
  });

  it('caps the crowd on the last waves, and the cap actually binds', () => {
    // A cap larger than the wave it governs is dead configuration. These are set
    // below the enemy count so they genuinely hold arrivals back.
    expect(arena.waves[0]!.maxConcurrent).toBeNull();
    for (const wave of arena.waves.slice(3)) {
      expect(wave.maxConcurrent).not.toBeNull();
      expect(wave.maxConcurrent!).toBeLessThan(wave.enemyCount);
    }
  });

  it('opens with a single enemy and adds one per wave', () => {
    // Reported from a session: three at once is not an introduction. The ramp is
    // now one more enemy each wave, which is the gentlest curve that still is one.
    expect(arena.waves.map((wave) => wave.enemyCount)).toEqual([1, 2, 3, 4, 5]);
  });

  it('uses every gate by the last waves', () => {
    expect(new Set(arena.waves[4]!.gates)).toEqual(new Set(GATE_NAMES));
  });

  it('gives the player time to breathe and to look around', () => {
    expect(arena.preparationSeconds).toBeGreaterThanOrEqual(3);
    expect(arena.betweenWavesSeconds).toBeGreaterThanOrEqual(5);
  });
});

describe('the HUD has words for all of this', () => {
  it('has every arena string in the Estonian catalogue', () => {
    const keys = Object.keys(et);
    for (const key of [
      'region.waveArena.name',
      'arena.wave',
      'arena.enemiesLeft',
      'arena.getReady',
      'arena.waveCleared',
      'arena.defeated',
      'arena.retrying',
      'arena.complete',
      'arena.playAgain',
    ]) {
      expect(keys, key).toContain(key);
    }
  });

  it('names the region through the catalogue, not with a display string', () => {
    expect(Object.keys(et)).toContain(region.nameKey);
  });
});
