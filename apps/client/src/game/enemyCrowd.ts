import type { ArenaSession, Region, WorldPoint } from '@adventure/game-core';
import { elevationAtWorld } from '@adventure/game-core';
import type { Scene } from '@babylonjs/core/scene';

import type { CharacterSource } from './character';
import { ENEMY_HEIGHT_METRES, createEnemyActor } from './enemy';
import type { Enemy } from './enemy';

/**
 * The bodies for however many enemies the wave has sent.
 *
 * A plain `Map` keyed by the id `game-core` already assigned, which is all this
 * needs to be. The brief warns against reaching for an ECS or an entity
 * framework here and it is right: there is one kind of thing, it has one
 * lifetime, and the interesting decisions all live in the simulation. What is
 * left is bookkeeping — make a body when one arrives, take it away when it has
 * finished falling over.
 */

/**
 * How long a corpse stays after the session has stopped tracking it.
 *
 * The session drops an enemy the moment it dies, because a wave counting its
 * dead should not have to reason about animation. But a body that vanishes on
 * the frame it dies makes a hammer feel like a delete key, so the actor outlives
 * its state just long enough to fall down.
 */
const DEATH_SECONDS = 1.1;

interface Dying {
  readonly actor: Enemy;
  seconds: number;
}

export interface EnemyCrowd {
  /** Draws every enemy the session holds, making and retiring bodies as needed. */
  readonly sync: (session: ArenaSession, deltaSeconds: number) => void;
  /** Flashes one enemy: it has just been hit. */
  readonly flash: (id: string) => void;
  /** Lets these enemies fall over and then takes them away. */
  readonly retire: (ids: readonly string[]) => void;
  /** Takes every body away at once, for a defeat or a replay. */
  readonly clear: () => void;
  readonly impactHeight: (at: WorldPoint) => number;
  /** Bodies currently drawn, corpses included. For the debug overlay. */
  readonly count: () => number;
  readonly dispose: () => void;
}

export function createEnemyCrowd(
  scene: Scene,
  region: Region,
  source: CharacterSource,
  characterHeightMetres: number,
  forwardOffsetRadians: number,
): EnemyCrowd {
  const actors = new Map<string, Enemy>();
  let dying: Dying[] = [];

  const build = (at: WorldPoint): Enemy =>
    createEnemyActor(
      scene,
      region,
      at,
      source.create({
        heightMetres: characterHeightMetres,
        forwardOffsetRadians,
      }),
    );

  return {
    sync: (session, deltaSeconds) => {
      for (const enemy of session.enemies) {
        let actor = actors.get(enemy.id);
        if (actor === undefined) {
          actor = build(enemy.state.position);
          actors.set(enemy.id, actor);
        }
        actor.render(enemy.state, deltaSeconds);
      }

      // Corpses keep being drawn — holding their last pose through the death
      // clip — and are disposed once, when their time is up.
      dying = dying.filter((corpse) => {
        corpse.seconds -= deltaSeconds;
        if (corpse.seconds > 0) {
          corpse.actor.renderLast(deltaSeconds);
          return true;
        }
        corpse.actor.dispose();
        return false;
      });
    },

    flash: (id) => {
      actors.get(id)?.flash();
    },

    retire: (ids) => {
      for (const id of ids) {
        const actor = actors.get(id);
        if (actor === undefined) {
          continue;
        }
        actors.delete(id);
        // Held at its final state so the death clip can finish; `renderLast`
        // is what keeps advancing it.
        dying.push({ actor, seconds: DEATH_SECONDS });
      }
    },

    clear: () => {
      for (const actor of actors.values()) {
        actor.dispose();
      }
      actors.clear();
      for (const corpse of dying) {
        corpse.actor.dispose();
      }
      dying = [];
    },

    impactHeight: (at) => elevationAtWorld(region, at.x, at.z) + ENEMY_HEIGHT_METRES * 0.6,

    count: () => actors.size + dying.length,

    dispose: () => {
      for (const actor of actors.values()) {
        actor.dispose();
      }
      actors.clear();
      for (const corpse of dying) {
        corpse.actor.dispose();
      }
      dying = [];
      source.dispose();
    },
  };
}
