import { describe, expect, it } from 'vitest';

import type { ArenaContext, ArenaDefinition, ArenaGates, ArenaSession } from '../src/arena';
import {
  advanceArena,
  createArenaSession,
  damageArenaEnemy,
  enemiesRemaining,
  livingEnemies,
  restartArena,
  spawnPointFor,
} from '../src/arena';
import { ENEMY, advanceEnemy, createEnemy } from '../src/enemy';
import { parseRegion } from '../src/region/parseRegion';
import type { Region } from '../src/region/types';

/**
 * The Wave Arena's rules, driven frame by frame with no renderer anywhere.
 *
 * The whole reason the wave machine lives in `game-core` is so a five-wave run
 * can be played out in a millisecond and checked exactly — the alternative is
 * finding out that wave four never ends by standing in it on a phone. Every
 * test here steps the same `advanceArena` the browser calls.
 */

/** A plain open room. The wave rules do not care what it looks like. */
function arenaRegion(): Region {
  const width = 24;
  const height = 24;
  const rows: string[] = [];
  for (let row = 0; row < height; row += 1) {
    let line = '';
    for (let col = 0; col < width; col += 1) {
      line += col === 0 || row === 0 || col === width - 1 || row === height - 1 ? '#' : '.';
    }
    rows.push(line);
  }

  return parseRegion({
    schemaVersion: 1,
    id: 'test-wave-arena',
    nameKey: 'region.testArena.name',
    legend: {
      '.': { walkable: true, elevation: 0, terrain: 'floor' },
      '#': { walkable: false, elevation: 0, terrain: 'wall' },
    },
    rows,
    objects: [{ id: 'spawn-player', type: 'player-spawn', tile: { col: 12, row: 12 } }],
  });
}

const GATES: ArenaGates = {
  north: [
    { x: 10, z: 21 },
    { x: 12, z: 21 },
    { x: 14, z: 21 },
  ],
  east: [
    { x: 21, z: 10 },
    { x: 21, z: 12 },
    { x: 21, z: 14 },
  ],
  south: [
    { x: 10, z: 3 },
    { x: 12, z: 3 },
    { x: 14, z: 3 },
  ],
  west: [
    { x: 3, z: 10 },
    { x: 3, z: 12 },
    { x: 3, z: 14 },
  ],
};

const ARENA: ArenaDefinition = {
  id: 'test-arena',
  preparationSeconds: 5,
  betweenWavesSeconds: 8,
  defeatPauseSeconds: 2.5,
  waves: [
    { enemyCount: 2, gates: ['north'], spawnIntervalSeconds: 1, maxConcurrent: null },
    { enemyCount: 3, gates: ['north', 'east'], spawnIntervalSeconds: 1, maxConcurrent: null },
    { enemyCount: 4, gates: ['east', 'west'], spawnIntervalSeconds: 1, maxConcurrent: 2 },
    { enemyCount: 2, gates: ['south'], spawnIntervalSeconds: 1, maxConcurrent: null },
    { enemyCount: 2, gates: ['north', 'south'], spawnIntervalSeconds: 1, maxConcurrent: null },
  ],
};

const CONTEXT: ArenaContext = { arena: ARENA, region: arenaRegion(), gates: GATES };

/** Far enough away that nothing reaches the player and interferes with a test. */
const FAR_AWAY = { x: 12, z: 12 };
const STEP = 1 / 30;

interface Run {
  session: ArenaSession;
  /** Every id that has ever spawned, in order. */
  readonly spawnedIds: string[];
  /** The largest number alive at any one moment. */
  maxAlive: number;
}

function begin(): Run {
  return { session: createArenaSession(), spawnedIds: [], maxAlive: 0 };
}

/** Steps the session for `seconds`, optionally killing whatever appears. */
function run(
  state: Run,
  seconds: number,
  options: { readonly killOnSight?: boolean; readonly playerAlive?: boolean } = {},
): Run {
  const frames = Math.round(seconds / STEP);
  for (let frame = 0; frame < frames; frame += 1) {
    const update = advanceArena(
      state.session,
      CONTEXT,
      { playerAt: FAR_AWAY, playerAlive: options.playerAlive ?? true },
      STEP,
    );
    state.session = update.session;
    for (const enemy of update.spawned) {
      state.spawnedIds.push(enemy.id);
    }
    state.maxAlive = Math.max(state.maxAlive, livingEnemies(state.session).length);

    if (options.killOnSight === true) {
      for (const enemy of livingEnemies(state.session)) {
        state.session = damageArenaEnemy(state.session, enemy.id, ENEMY.maxHealth);
      }
    }
  }
  return state;
}

describe('wave progression', () => {
  it('waits out the preparation phase before the first wave', () => {
    const state = run(begin(), 4);
    expect(state.session.phase).toBe('preparing');
    expect(state.session.enemies).toHaveLength(0);

    run(state, 2);
    expect(state.session.phase).toBe('waveActive');
    expect(state.session.waveIndex).toBe(0);
  });

  it('sends the first enemy as the wave opens, not an interval later', () => {
    // The player has already sat through a countdown; opening the wave with
    // another silence makes it look as though nothing happened.
    const state = run(begin(), 5.2);
    expect(state.session.spawnedThisWave).toBe(1);
  });

  it('staggers the rest rather than dropping them in at once', () => {
    const state = run(begin(), 5.2);
    expect(livingEnemies(state.session)).toHaveLength(1);
    run(state, 1);
    expect(livingEnemies(state.session)).toHaveLength(2);
  });

  it('does not clear a wave while an enemy is still standing', () => {
    const state = run(begin(), 30);
    expect(state.session.spawnedThisWave).toBe(2);
    expect(livingEnemies(state.session).length).toBeGreaterThan(0);
    expect(state.session.phase).toBe('waveActive');
  });

  it('does not clear a wave before its reinforcements have arrived', () => {
    /*
     * The trap this guards is the obvious implementation: "no enemies alive, so
     * the wave is over". Kill the first arrival before the second is due and
     * the wave is momentarily empty while one enemy is still owed.
     */
    const state = run(begin(), 5.2);
    state.session = damageArenaEnemy(state.session, 'enemy-001', ENEMY.maxHealth);
    run(state, STEP * 2);

    expect(livingEnemies(state.session)).toHaveLength(0);
    expect(state.session.spawnedThisWave).toBeLessThan(2);
    expect(state.session.phase).toBe('waveActive');
  });

  it('clears a wave once everything has arrived and died', () => {
    // Wave one is two enemies a second apart, killed as they land, so it is over
    // a little after six seconds: five of preparation and one of stagger.
    const state = run(begin(), 8, { killOnSight: true });
    expect(state.session.phase).toBe('betweenWaves');
    expect(state.session.waveIndex).toBe(1);
    expect(state.session.enemies).toHaveLength(0);
  });

  it('gives a breather before the next wave starts', () => {
    const state = run(begin(), 8, { killOnSight: true });
    expect(state.session.phase).toBe('betweenWaves');

    run(state, 5); // ~7s into an 8s breather
    expect(state.session.phase).toBe('betweenWaves');
    run(state, 2);
    expect(state.session.phase).toBe('waveActive');
    expect(state.session.waveIndex).toBe(1);
  });

  it('completes the arena after the last wave', () => {
    const state = run(begin(), 200, { killOnSight: true });
    expect(state.session.phase).toBe('complete');
    expect(state.session.waveIndex).toBe(ARENA.waves.length - 1);
    expect(state.session.enemies).toHaveLength(0);
  });

  it('runs every wave on the way through, in order', () => {
    const state = begin();
    const seen: number[] = [];
    for (let frame = 0; frame < 6000; frame += 1) {
      const update = advanceArena(
        state.session,
        CONTEXT,
        { playerAt: FAR_AWAY, playerAlive: true },
        STEP,
      );
      state.session = update.session;
      if (state.session.phase === 'waveActive' && seen.at(-1) !== state.session.waveIndex) {
        seen.push(state.session.waveIndex);
      }
      for (const enemy of livingEnemies(state.session)) {
        state.session = damageArenaEnemy(state.session, enemy.id, ENEMY.maxHealth);
      }
      if (state.session.phase === 'complete') {
        break;
      }
    }
    expect(seen).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('enemies arrive hunting', () => {
  it('spawns them already pursuing, not idling at the gate', () => {
    /*
     * Found by playing it. The gates sit on the perimeter of a 36 x 28 m arena,
     * so an enemy arriving at the north gate stands about 22 m from a player at
     * the south — far outside the eight metres at which a wandering enemy
     * notices anyone. Three of them stood at the gate doing nothing and the wave
     * could never be cleared.
     */
    const state = run(begin(), 5.2);
    expect(state.session.enemies[0]?.state.phase).toBe('pursue');
    expect(state.session.enemies[0]?.state.committed).toBe(true);
  });

  it('keeps them hunting from the far side of the arena', () => {
    const state = run(begin(), 5.2);
    const far = { x: 2, z: 2 }; // the opposite corner, well beyond aggro range

    let session = state.session;
    for (let frame = 0; frame < 30; frame += 1) {
      session = advanceArena(session, CONTEXT, { playerAt: far, playerAlive: true }, STEP).session;
    }

    // It must not shrug and go back to idle just because the player is distant.
    expect(session.enemies[0]?.state.phase).toBe('pursue');
  });

  it('leaves an ordinary enemy alone, which is the behaviour this did not break', () => {
    const wandering = createEnemy({ x: 2, z: 2 });
    expect(wandering.phase).toBe('idle');
    expect(wandering.committed).toBe(false);

    const update = advanceEnemy(wandering, CONTEXT.region, { x: 20, z: 20 }, STEP);
    expect(update.state.phase).toBe('idle');
  });
});

describe('spawning', () => {
  it('sends exactly the number of enemies the wave asks for', () => {
    const state = run(begin(), 8, { killOnSight: true });
    expect(state.spawnedIds).toHaveLength(ARENA.waves[0]!.enemyCount);
  });

  it('gives every enemy a stable, unique id', () => {
    const state = run(begin(), 200, { killOnSight: true });
    const total = ARENA.waves.reduce((sum, wave) => sum + wave.enemyCount, 0);

    expect(state.spawnedIds).toHaveLength(total);
    expect(new Set(state.spawnedIds).size).toBe(total);
    expect(state.spawnedIds[0]).toBe('enemy-001');
  });

  it('spreads arrivals across a wave gates and slots', () => {
    const wave = ARENA.waves[1]!; // north + east
    const first = spawnPointFor(wave, GATES, 0);
    const second = spawnPointFor(wave, GATES, 1);
    const third = spawnPointFor(wave, GATES, 2);

    expect(first).toEqual(GATES.north[0]);
    expect(second).toEqual(GATES.east[0]);
    // Back to north, but the next slot along — not the same paving stone.
    expect(third).toEqual(GATES.north[1]);
  });

  it('only ever picks a point the arena actually has', () => {
    const wave = ARENA.waves[3]!; // all four gates
    const known = Object.values(GATES).flat();
    for (let index = 0; index < 20; index += 1) {
      expect(known).toContainEqual(spawnPointFor(wave, GATES, index));
    }
  });

  it('honours the maximum-concurrent cap', () => {
    // Wave three caps at two. Run to it without killing anything, so the cap is
    // the only thing that can hold the count down.
    const state = begin();
    run(state, 8, { killOnSight: true }); // clear wave one
    run(state, 9); // breather into wave two
    run(state, 6, { killOnSight: true }); // clear wave two
    run(state, 9); // breather into wave three
    state.maxAlive = 0;
    run(state, 25);

    expect(state.session.waveIndex).toBe(2);
    expect(state.maxAlive).toBe(2);
  });

  it('does not spawn anything once the arena is complete', () => {
    const state = run(begin(), 200, { killOnSight: true });
    expect(state.session.phase).toBe('complete');

    const before = state.spawnedIds.length;
    run(state, 30);
    expect(state.spawnedIds).toHaveLength(before);
    expect(state.session.enemies).toHaveLength(0);
  });
});

describe('player defeat', () => {
  function reachWaveThree(): Run {
    const state = begin();
    run(state, 20, { killOnSight: true });
    run(state, 9);
    expect(state.session.waveIndex).toBe(2);
    expect(state.session.phase).toBe('waveActive');
    return state;
  }

  it('restarts the wave the player died on, not the whole run', () => {
    const state = reachWaveThree();
    run(state, 4); // let some of wave three arrive

    run(state, STEP, { playerAlive: false });
    expect(state.session.phase).toBe('playerDefeated');
    expect(state.session.waveIndex).toBe(2);

    run(state, 3);
    expect(state.session.phase).toBe('waveActive');
    expect(state.session.waveIndex).toBe(2);
  });

  it('takes the wave the player lost to back to zero', () => {
    const state = reachWaveThree();
    run(state, 5);
    expect(state.session.spawnedThisWave).toBeGreaterThan(0);

    run(state, STEP, { playerAlive: false });
    run(state, 3);

    expect(state.session.defeatedThisWave).toBe(0);
    // Only the arrivals since the restart; the old ones are gone entirely.
    expect(state.session.spawnedThisWave).toBeLessThanOrEqual(2);
  });

  it('clears the enemies that were on the floor', () => {
    const state = reachWaveThree();
    run(state, 4);
    expect(livingEnemies(state.session).length).toBeGreaterThan(0);

    run(state, STEP, { playerAlive: false });
    expect(state.session.enemies).toHaveLength(0);
  });

  it('reports the ids it removed, so their bodies can be taken away', () => {
    const state = reachWaveThree();
    run(state, 4);
    const standing = livingEnemies(state.session).map((enemy) => enemy.id);

    const update = advanceArena(
      state.session,
      CONTEXT,
      { playerAt: FAR_AWAY, playerAlive: false },
      STEP,
    );
    expect(update.defeated).toEqual(standing);
  });

  it('leaves waves one and two alone — they are not replayed', () => {
    const state = reachWaveThree();
    run(state, STEP, { playerAlive: false });
    run(state, 3);
    expect(state.session.waveIndex).toBe(2);
  });
});

describe('replay', () => {
  it('returns a completed arena to preparation with nothing left over', () => {
    const state = run(begin(), 200, { killOnSight: true });
    expect(state.session.phase).toBe('complete');

    const fresh = restartArena();
    expect(fresh.phase).toBe('preparing');
    expect(fresh.waveIndex).toBe(0);
    expect(fresh.enemies).toHaveLength(0);
    expect(fresh.phaseSeconds).toBe(0);
    expect(fresh.spawnedThisWave).toBe(0);
    expect(fresh.defeatedThisWave).toBe(0);
    expect(fresh.sinceSpawnSeconds).toBe(0);
  });

  it('plays again from wave one after a replay', () => {
    const replayed: Run = { session: restartArena(), spawnedIds: [], maxAlive: 0 };
    run(replayed, 6);
    expect(replayed.session.phase).toBe('waveActive');
    expect(replayed.session.waveIndex).toBe(0);
    expect(replayed.spawnedIds[0]).toBe('enemy-001');
  });
});

describe('the HUD numbers', () => {
  it('counts enemies that have not arrived yet as still remaining', () => {
    // "1 left" with six walking through the gate would be worse than no number.
    const state = run(begin(), 5.2);
    expect(livingEnemies(state.session)).toHaveLength(1);
    expect(enemiesRemaining(state.session, ARENA)).toBe(2);
  });

  it('shows nothing to fight between waves', () => {
    const state = run(begin(), 20, { killOnSight: true });
    expect(state.session.phase).toBe('betweenWaves');
    expect(enemiesRemaining(state.session, ARENA)).toBe(0);
  });
});
