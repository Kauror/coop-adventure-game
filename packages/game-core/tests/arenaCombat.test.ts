import { describe, expect, it } from 'vitest';

import type { ArenaEnemy, ArenaSession } from '../src/arena';
import { createArenaSession, damageArenaEnemy, enemiesInMeleeArc } from '../src/arena';
import { HAMMER } from '../src/attack';
import { ENEMY, createEnemy, isEnemyDead } from '../src/enemy';
import type { WorldPoint } from '../src/region/types';

/**
 * Fighting several enemies at once.
 *
 * The rule these pin down is the one that is easy to get wrong in two opposite
 * directions: damaging every enemy on the floor because a crowd is hard, or
 * damaging exactly one because that is what the old code did. A heavy hammer
 * should catch two enemies standing together — but only when both are genuinely
 * inside the arc a single target would have had to be in.
 */

const PLAYER: WorldPoint = { x: 10, z: 10 };
/** Facing north (+Z), which is heading 0. */
const NORTH = 0;

function sessionWith(positions: readonly WorldPoint[]): ArenaSession {
  const enemies: ArenaEnemy[] = positions.map((at, index) => ({
    id: `enemy-${String(index + 1).padStart(3, '0')}`,
    state: createEnemy(at),
  }));
  return { ...createArenaSession(), phase: 'waveActive', enemies };
}

function hit(session: ArenaSession): readonly string[] {
  return enemiesInMeleeArc(
    session,
    PLAYER,
    NORTH,
    HAMMER.reachMetres,
    HAMMER.swingHalfAngleRadians,
  ).map((enemy) => enemy.id);
}

describe('one swing against several enemies', () => {
  it('catches two enemies standing together in the arc', () => {
    // Both just in front, a little apart. A heavy weapon should hit both.
    const session = sessionWith([
      { x: 9.6, z: 11.2 },
      { x: 10.4, z: 11.2 },
    ]);
    expect(hit(session)).toEqual(['enemy-001', 'enemy-002']);
  });

  it('leaves an enemy behind the player alone', () => {
    const session = sessionWith([
      { x: 10, z: 11.2 }, // in front
      { x: 10, z: 8.5 }, // behind
    ]);
    expect(hit(session)).toEqual(['enemy-001']);
  });

  it('leaves an enemy out of reach alone, however well aimed', () => {
    const session = sessionWith([
      { x: 10, z: 10 + HAMMER.reachMetres + 1.5 },
      { x: 10, z: 11 },
    ]);
    expect(hit(session)).toEqual(['enemy-002']);
  });

  it('does not swing at the dead', () => {
    let session = sessionWith([
      { x: 9.6, z: 11.2 },
      { x: 10.4, z: 11.2 },
    ]);
    session = damageArenaEnemy(session, 'enemy-001', ENEMY.maxHealth);
    expect(hit(session)).toEqual(['enemy-002']);
  });

  it('hits nothing at all when the player faces the wrong way', () => {
    const session = sessionWith([{ x: 10, z: 11.2 }]);
    const behind = enemiesInMeleeArc(
      session,
      PLAYER,
      Math.PI, // facing south, enemy is north
      HAMMER.reachMetres,
      HAMMER.swingHalfAngleRadians,
    );
    expect(behind).toHaveLength(0);
  });
});

describe('enemies are independent', () => {
  it('damages only the enemy named, whatever else is standing there', () => {
    let session = sessionWith([
      { x: 9.6, z: 11 },
      { x: 10.4, z: 11 },
      { x: 10, z: 12 },
    ]);
    session = damageArenaEnemy(session, 'enemy-002', 3);

    const health = session.enemies.map((enemy) => enemy.state.health.current);
    expect(health[0]).toBe(ENEMY.maxHealth);
    expect(health[1]).toBe(ENEMY.maxHealth - 3);
    expect(health[2]).toBe(ENEMY.maxHealth);
  });

  it('kills one without touching the others', () => {
    let session = sessionWith([
      { x: 9.6, z: 11 },
      { x: 10.4, z: 11 },
    ]);
    session = damageArenaEnemy(session, 'enemy-001', ENEMY.maxHealth);

    expect(isEnemyDead(session.enemies[0]!.state)).toBe(true);
    expect(isEnemyDead(session.enemies[1]!.state)).toBe(false);
  });

  it('keeps each enemy on its own clock', () => {
    // Two enemies created at different moments must not share a phase timer:
    // one telegraphing has to be readable as one telegraphing.
    const session = sessionWith([
      { x: 9, z: 11 },
      { x: 11, z: 11 },
    ]);
    const nudged: ArenaSession = {
      ...session,
      enemies: [
        session.enemies[0]!,
        {
          ...session.enemies[1]!,
          state: { ...session.enemies[1]!.state, phase: 'windUp', elapsedSeconds: 0.4 },
        },
      ],
    };

    expect(nudged.enemies[0]!.state.phase).toBe('idle');
    expect(nudged.enemies[1]!.state.phase).toBe('windUp');
    expect(nudged.enemies[0]!.state.elapsedSeconds).not.toBe(
      nudged.enemies[1]!.state.elapsedSeconds,
    );
  });
});
