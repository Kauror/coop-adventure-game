import { isWithinMeleeArc } from './combat';
import { advanceEnemy, createEnemy, damageEnemy, isEnemyDead } from './enemy';
import type { EnemyState } from './enemy';
import type { Region, WorldPoint } from './region/types';

/**
 * The Wave Arena's session rules.
 *
 * Pure TypeScript, like everything else here: no Babylon, no DOM, no clock of
 * its own. It is handed a delta and the player's position and returns the next
 * session, which is what lets the whole five-wave run be tested in milliseconds
 * and lets a future server run exactly these rules (PLAN §4).
 *
 * The enemy itself needed **no** generalisation to support a crowd — `enemy.ts`
 * was already a pure `state -> state` function with no singleton anywhere. What
 * was missing was an owner: something to decide when enemies appear, to give
 * them identities that survive a frame, and to know when a wave is over. That is
 * all this is.
 */

export type GateName = 'north' | 'east' | 'south' | 'west';

export const GATE_NAMES: readonly GateName[] = ['north', 'east', 'south', 'west'];

/** Where each gate can put an enemy. Several slots per gate, so arrivals spread. */
export type ArenaGates = Readonly<Record<GateName, readonly WorldPoint[]>>;

export interface WaveDefinition {
  /** How many enemies this wave sends in total. */
  readonly enemyCount: number;
  /** Which gates they come from, used in order and then repeated. */
  readonly gates: readonly GateName[];
  /** Seconds between one arrival and the next. */
  readonly spawnIntervalSeconds: number;
  /**
   * How many may be alive at once, or `null` for no limit.
   *
   * This is the difficulty dial that does not touch the enemy. Ten enemies with
   * a cap of four is a long fight against a steady stream; ten with no cap is a
   * mob that surrounds a child. Same enemy, same health, same damage.
   */
  readonly maxConcurrent: number | null;
}

export interface ArenaDefinition {
  readonly id: string;
  /** Quiet seconds before the first wave, so the player can look around. */
  readonly preparationSeconds: number;
  /** Quiet seconds between one wave being cleared and the next arriving. */
  readonly betweenWavesSeconds: number;
  /** How long the defeat message shows before the wave restarts. */
  readonly defeatPauseSeconds: number;
  readonly waves: readonly WaveDefinition[];
}

/**
 * `preparing` -> `waveActive` -> `betweenWaves` -> ... -> `complete`, with
 * `playerDefeated` as a detour that returns to the *same* wave.
 */
export type ArenaPhase =
  'preparing' | 'waveActive' | 'betweenWaves' | 'playerDefeated' | 'complete';

/** An enemy in play, and the identity that follows it from spawn to corpse. */
export interface ArenaEnemy {
  readonly id: string;
  readonly state: EnemyState;
}

export interface ArenaSession {
  readonly phase: ArenaPhase;
  /** Zero-based index into `waves`. Stays put across a defeat, which is the point. */
  readonly waveIndex: number;
  /** Seconds spent in the current phase. */
  readonly phaseSeconds: number;
  readonly enemies: readonly ArenaEnemy[];
  /** How many of this wave's enemies have arrived so far. */
  readonly spawnedThisWave: number;
  /** How many of this wave's enemies are dead. */
  readonly defeatedThisWave: number;
  /** Seconds since the last arrival, against the wave's interval. */
  readonly sinceSpawnSeconds: number;
  /** Next number for an enemy id. Never reused, so ids are unique for the session. */
  readonly nextEnemyNumber: number;
}

export interface ArenaUpdate {
  readonly session: ArenaSession;
  /** Enemies that arrived this frame, so the caller can build something to draw. */
  readonly spawned: readonly ArenaEnemy[];
  /** Ids whose swing connected this frame. The caller decides what it costs. */
  readonly strikes: readonly string[];
  /** Ids that died this frame, so the caller can take their bodies away. */
  readonly defeated: readonly string[];
  /** True on the frame the phase changed, for a sound or a HUD beat. */
  readonly phaseChanged: boolean;
}

export interface ArenaContext {
  readonly arena: ArenaDefinition;
  readonly region: Region;
  readonly gates: ArenaGates;
}

export interface ArenaInput {
  readonly playerAt: WorldPoint;
  /** False once the player's health reaches zero. */
  readonly playerAlive: boolean;
}

/** Ids read `enemy-001`, so a debug overlay and a log agree about who is who. */
function enemyId(index: number): string {
  return `enemy-${String(index).padStart(3, '0')}`;
}

export function createArenaSession(): ArenaSession {
  return {
    phase: 'preparing',
    waveIndex: 0,
    phaseSeconds: 0,
    enemies: [],
    spawnedThisWave: 0,
    defeatedThisWave: 0,
    sinceSpawnSeconds: 0,
    nextEnemyNumber: 1,
  };
}

export function currentWave(
  session: ArenaSession,
  arena: ArenaDefinition,
): WaveDefinition | undefined {
  return arena.waves[session.waveIndex];
}

/** Enemies still standing. The HUD's "enemies remaining" is this plus the unspawned. */
export function livingEnemies(session: ArenaSession): readonly ArenaEnemy[] {
  return session.enemies.filter((enemy) => !isEnemyDead(enemy.state));
}

/**
 * How many of this wave the player still has to deal with.
 *
 * Deliberately counts the ones that have not arrived yet. A HUD that showed only
 * what is on screen would read "1 left" with six more walking through the gate,
 * which is worse than no number at all.
 */
export function enemiesRemaining(session: ArenaSession, arena: ArenaDefinition): number {
  const wave = currentWave(session, arena);
  if (wave === undefined || session.phase !== 'waveActive') {
    return 0;
  }
  return wave.enemyCount - session.defeatedThisWave;
}

/**
 * Where the next arrival stands.
 *
 * Round-robin across the wave's gates and then across each gate's slots, keyed
 * off how many have already arrived. Deterministic on purpose — a wave that
 * spawns differently on a re-run cannot be tested, and a server replaying these
 * rules has to reach the same answer as the browser did.
 */
export function spawnPointFor(
  wave: WaveDefinition,
  gates: ArenaGates,
  spawnIndex: number,
): WorldPoint | undefined {
  if (wave.gates.length === 0) {
    return undefined;
  }

  const gate = wave.gates[spawnIndex % wave.gates.length];
  if (gate === undefined) {
    return undefined;
  }

  const slots = gates[gate];
  if (slots.length === 0) {
    return undefined;
  }

  // Advance through a gate's slots once per full pass over the gates, so two
  // enemies from the same gate in a row do not land on the same paving stone.
  const pass = Math.floor(spawnIndex / wave.gates.length);
  return slots[pass % slots.length];
}

/** Starts a wave from nothing: no enemies, no counters, clock at zero. */
function beginWave(session: ArenaSession, waveIndex: number, phase: ArenaPhase): ArenaSession {
  return {
    ...session,
    phase,
    waveIndex,
    phaseSeconds: 0,
    enemies: [],
    spawnedThisWave: 0,
    defeatedThisWave: 0,
    sinceSpawnSeconds: 0,
  };
}

/**
 * Which enemies a swing legitimately reaches.
 *
 * Here rather than in the client because §15 of the brief is right: "hit
 * everything nearby" and "hit the one enemy we happen to hold a reference to"
 * are both easy, both wrong, and both invisible until a child is surrounded. A
 * heavy hammer *should* catch two enemies standing together — but only because
 * they are genuinely both inside the same arc that a single target would have
 * had to be in.
 *
 * The reach and the angle are the caller's, unchanged from the single-enemy
 * fight: this adds no new rule, it just stops assuming there is one candidate.
 */
export function enemiesInMeleeArc(
  session: ArenaSession,
  origin: WorldPoint,
  facing: number,
  reachMetres: number,
  halfAngleRadians: number,
): readonly ArenaEnemy[] {
  return session.enemies.filter(
    (enemy) =>
      !isEnemyDead(enemy.state) &&
      isWithinMeleeArc(origin, facing, enemy.state.position, reachMetres, halfAngleRadians),
  );
}

/** Applies damage to one enemy by id. Everything else is untouched. */
export function damageArenaEnemy(session: ArenaSession, id: string, amount: number): ArenaSession {
  return {
    ...session,
    enemies: session.enemies.map((enemy) =>
      enemy.id === id ? { ...enemy, state: damageEnemy(enemy.state, amount) } : enemy,
    ),
  };
}

/** Back to the start: wave one, nothing alive, every counter cleared. */
export function restartArena(): ArenaSession {
  return createArenaSession();
}

/**
 * Advances the whole session one frame.
 *
 * The ordering inside matters and is the part worth reading: enemies are stepped
 * first, then the dead are counted, and only then is the wave asked whether it
 * is over. Asking first would clear a wave on the frame its last enemy died
 * while reinforcements were still scheduled.
 */
export function advanceArena(
  session: ArenaSession,
  context: ArenaContext,
  input: ArenaInput,
  deltaSeconds: number,
): ArenaUpdate {
  const still: ArenaUpdate = {
    session,
    spawned: [],
    strikes: [],
    defeated: [],
    phaseChanged: false,
  };

  if (deltaSeconds <= 0 || session.phase === 'complete') {
    return still;
  }

  const { arena, region, gates } = context;
  const elapsed = session.phaseSeconds + deltaSeconds;

  // The player going down interrupts anything except a run that is already over.
  if (!input.playerAlive && session.phase !== 'playerDefeated') {
    return {
      session: { ...session, phase: 'playerDefeated', phaseSeconds: 0, enemies: [] },
      spawned: [],
      strikes: [],
      defeated: session.enemies.filter((e) => !isEnemyDead(e.state)).map((e) => e.id),
      phaseChanged: true,
    };
  }

  switch (session.phase) {
    case 'preparing':
    case 'betweenWaves': {
      const wait =
        session.phase === 'preparing' ? arena.preparationSeconds : arena.betweenWavesSeconds;
      if (elapsed >= wait) {
        return {
          session: beginWave(session, session.waveIndex, 'waveActive'),
          spawned: [],
          strikes: [],
          defeated: [],
          phaseChanged: true,
        };
      }
      return { ...still, session: { ...session, phaseSeconds: elapsed } };
    }

    case 'playerDefeated': {
      if (elapsed >= arena.defeatPauseSeconds) {
        // The *same* wave, from the beginning. Losing costs the attempt, never
        // the run: a child who dies on wave four does not replay waves one to
        // three to get back to the part that beat them.
        return {
          session: beginWave(session, session.waveIndex, 'waveActive'),
          spawned: [],
          strikes: [],
          defeated: [],
          phaseChanged: true,
        };
      }
      return { ...still, session: { ...session, phaseSeconds: elapsed } };
    }

    case 'waveActive': {
      const wave = currentWave(session, arena);
      if (wave === undefined) {
        return {
          session: { ...session, phase: 'complete', phaseSeconds: 0, enemies: [] },
          spawned: [],
          strikes: [],
          defeated: [],
          phaseChanged: true,
        };
      }

      // 1. Step every enemy independently. One telegraphing does not telegraph
      //    the rest: each carries its own timers, because each is its own state.
      const strikes: string[] = [];
      const stepped = session.enemies.map((enemy) => {
        const update = advanceEnemy(enemy.state, region, input.playerAt, deltaSeconds);
        if (update.strikeLanded) {
          strikes.push(enemy.id);
        }
        return { id: enemy.id, state: update.state };
      });

      /*
       * 2. Count the dead — by looking, not by watching them die.
       *
       * The first version asked `advanceEnemy` whether each enemy had *just*
       * died, and so counted nothing at all: almost every enemy is killed by the
       * player's hammer, which damages it from outside this function, so by the
       * time the next frame stepped it the enemy was already dead and the
       * transition had been missed. Waves could never complete.
       *
       * Since the dead are dropped from the session on the same frame they are
       * counted, anything dead in the list is dead since last frame — however it
       * died. One rule, no bookkeeping, and it cannot double-count.
       */
      const justDefeated = stepped.filter((enemy) => isEnemyDead(enemy.state)).map((e) => e.id);
      const defeatedThisWave = session.defeatedThisWave + justDefeated.length;

      // Bodies are dropped from the session the moment they are counted. The
      // caller is told which ids went so it can dispose their meshes; keeping
      // corpses in the list would make "alive" a filter every reader had to
      // remember to apply.
      const alive = stepped.filter((enemy) => !isEnemyDead(enemy.state));

      // 3. Reinforcements.
      const spawned: ArenaEnemy[] = [];
      let sinceSpawn = session.sinceSpawnSeconds + deltaSeconds;
      let spawnedThisWave = session.spawnedThisWave;
      let nextEnemyNumber = session.nextEnemyNumber;

      const roomFor = (): boolean =>
        wave.maxConcurrent === null || alive.length + spawned.length < wave.maxConcurrent;

      // The first enemy of a wave arrives immediately; the rest wait their turn.
      // Otherwise a wave opens with its own interval of silence on top of the
      // countdown the player has already sat through, and the wave appears not
      // to have started.
      const due = (): boolean => spawnedThisWave === 0 || sinceSpawn >= wave.spawnIntervalSeconds;

      // A loop, not an `if`: a long frame — a phone waking, a stall — must not
      // silently swallow an arrival and leave a wave that can never complete.
      while (spawnedThisWave < wave.enemyCount && due() && roomFor()) {
        const at = spawnPointFor(wave, gates, spawnedThisWave);
        if (at === undefined) {
          break;
        }
        // Committed: it walks in already hunting. The gates are on the
        // perimeter and the player may be 22 m away, which is well outside the
        // distance at which a wandering enemy would notice anyone.
        spawned.push({ id: enemyId(nextEnemyNumber), state: createEnemy(at, true) });
        nextEnemyNumber += 1;
        sinceSpawn = spawnedThisWave === 0 ? 0 : sinceSpawn - wave.spawnIntervalSeconds;
        spawnedThisWave += 1;
      }

      // While the cap is full the clock stops rather than banking credit, or
      // killing four at once would empty the rest of the wave onto the floor in
      // a single frame.
      if (!roomFor()) {
        sinceSpawn = Math.min(sinceSpawn, wave.spawnIntervalSeconds);
      }

      const enemies = [...alive, ...spawned];

      // 4. Only now ask whether the wave is over. Both halves are required: no
      //    reinforcements left to send, and nothing left standing.
      const allSpawned = spawnedThisWave >= wave.enemyCount;
      const allDefeated = defeatedThisWave >= wave.enemyCount;
      if (allSpawned && allDefeated) {
        const lastWave = session.waveIndex >= arena.waves.length - 1;
        return {
          session: {
            ...session,
            phase: lastWave ? 'complete' : 'betweenWaves',
            waveIndex: lastWave ? session.waveIndex : session.waveIndex + 1,
            phaseSeconds: 0,
            enemies: [],
            spawnedThisWave,
            defeatedThisWave,
            sinceSpawnSeconds: 0,
            nextEnemyNumber,
          },
          spawned,
          strikes,
          defeated: justDefeated,
          phaseChanged: true,
        };
      }

      return {
        session: {
          ...session,
          phaseSeconds: elapsed,
          enemies,
          spawnedThisWave,
          defeatedThisWave,
          sinceSpawnSeconds: sinceSpawn,
          nextEnemyNumber,
        },
        spawned,
        strikes,
        defeated: justDefeated,
        phaseChanged: false,
      };
    }

    default:
      return still;
  }
}
