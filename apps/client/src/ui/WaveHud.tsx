import type { ArenaDefinition, ArenaSession } from '@adventure/game-core';
import { enemiesRemaining } from '@adventure/game-core';

import { t } from '../i18n';

/**
 * What wave it is, how much of it is left, and how long until the next one.
 *
 * Three constraints shaped this and are worth stating, because they are what
 * stopped it becoming a panel:
 *
 *  - it sits **top-centre**, which is the only part of a phone held in landscape
 *    that neither thumb covers and nothing in the fight happens in;
 *  - it is **numbers first**. Half the players cannot read yet, so "3" and a row
 *    of enemies have to carry it and the Estonian is for the older ones;
 *  - it **never blocks a touch** (`pointer-events: none`), because the whole
 *    surface under it is the game.
 *
 * The countdowns are ceilinged rather than rounded: a timer should show "1"
 * for the last whole second and reach zero exactly when the wave does.
 *
 * **It does not stay up during the fight.** It announces the wave and then gets
 * out of the way: reported from a session as a tab in the middle obstructing the
 * view, which it was — a counter that is only interesting at the start of a wave
 * has no business sitting over the arena for the rest of it. The countdown
 * phases keep it, because during those the countdown *is* the screen.
 */

/** How long a wave's banner stays up after the wave begins. */
const BANNER_SECONDS = 2.5;

function secondsLeft(session: ArenaSession, total: number): number {
  return Math.max(0, Math.ceil(total - session.phaseSeconds));
}

export interface WaveHudProps {
  readonly session: ArenaSession;
  readonly arena: ArenaDefinition;
  readonly onReplay: () => void;
}

export function WaveHud({ session, arena, onReplay }: WaveHudProps) {
  const waveNumber = session.waveIndex + 1;
  const waveCount = arena.waves.length;

  if (session.phase === 'complete') {
    return (
      <div class="ui-arena ui-arena--final">
        <strong class="ui-arena__headline">{t('arena.complete')}</strong>
        <button type="button" class="ui-arena__replay" onClick={onReplay}>
          {t('arena.playAgain')}
        </button>
      </div>
    );
  }

  if (session.phase === 'playerDefeated') {
    return (
      <div class="ui-arena ui-arena--final">
        <strong class="ui-arena__headline">{t('arena.defeated')}</strong>
        <div class="ui-arena__line">
          {t('arena.retrying')} · {t('arena.wave')} {waveNumber}
        </div>
      </div>
    );
  }

  // Preparing and between waves are the same thing to a player — a countdown to
  // the next wave — so they read the same, and only the word above them differs.
  if (session.phase === 'preparing' || session.phase === 'betweenWaves') {
    const total =
      session.phase === 'preparing' ? arena.preparationSeconds : arena.betweenWavesSeconds;
    return (
      <div class="ui-arena">
        <div class="ui-arena__line">
          {session.phase === 'preparing' ? t('arena.getReady') : t('arena.waveCleared')}
        </div>
        <strong class="ui-arena__headline">
          {t('arena.wave')} {waveNumber}/{waveCount}
        </strong>
        <div class="ui-arena__countdown">{secondsLeft(session, total)}</div>
      </div>
    );
  }

  // Mid-fight: say nothing. The enemies are the information.
  if (session.phaseSeconds > BANNER_SECONDS) {
    return null;
  }

  return (
    <div class="ui-arena">
      <strong class="ui-arena__headline">
        {t('arena.wave')} {waveNumber}/{waveCount}
      </strong>
      <div class="ui-arena__line">
        {enemiesRemaining(session, arena)} {t('arena.enemiesLeft')}
      </div>
    </div>
  );
}
