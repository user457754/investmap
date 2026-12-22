// The "Taso" radio buttons above the statistic groups: postal code areas or municipalities. The
// Kunta level's code and data are loaded when it is first chosen; while they load the buttons
// report that they are busy, and a failed load keeps the postal code level with an error note.
// Without municipality data in the manifest, "Kunta" is disabled with a note.

import type { DataManifest } from '../core/data-manifest.ts';
import type { Level } from '../core/level.ts';
import { t, type MessageId } from '../i18n/index.ts';
import type { KuntaLevel } from '../kunta/level.ts';

export interface LevelSwitchOptions {
  manifest: DataManifest;
  /**
   * Called when the shown level changes, with the Kunta level's code and data at that level; the
   * switch stays busy until it is done.
   */
  onChange: (level: Level, kunta: KuntaLevel | null) => Promise<void> | void;
  /** Tells screen readers of the new level. */
  announce: (text: string) => void;
}

export interface LevelSwitch {
  level(): Level;
  /** Shows `level`, loading the Kunta level first if needed; stays at `pno` if that fails. */
  set(level: Level): Promise<void>;
}

const input = (value: Level) =>
  document.querySelector<HTMLInputElement>(`#level input[value="${value}"]`) as HTMLInputElement;

export function createLevelSwitch(options: LevelSwitchOptions): LevelSwitch {
  const fieldset = document.getElementById('level') as HTMLFieldSetElement;
  const note = document.getElementById('level-note') as HTMLElement;
  const error = document.getElementById('level-error') as HTMLElement;
  for (const el of fieldset.querySelectorAll<HTMLElement>('[data-t]')) {
    el.textContent = t(el.dataset.t as MessageId);
  }
  const kunta = input('kunta');
  if (!options.manifest.kunta) {
    kunta.disabled = true;
    note.textContent = t('level.soon');
    note.hidden = false;
  }

  let level: Level = 'pno';
  let loading: Promise<KuntaLevel | null> | undefined;
  /** The Kunta level's code and data, loaded once; null when they could not be loaded. */
  const load = () =>
    (loading ??= import('../kunta/level.ts')
      .then(({ loadKuntaLevel }) => loadKuntaLevel(options.manifest))
      .catch(() => {
        loading = undefined;
        return null;
      }));

  let seq = 0;
  async function set(next: Level): Promise<void> {
    const mine = ++seq;
    error.hidden = true;
    fieldset.removeAttribute('aria-busy');
    if (next === 'kunta' && kunta.disabled) next = 'pno';
    input(next).checked = true;
    let data: KuntaLevel | null = null;
    if (next === level) return;
    fieldset.setAttribute('aria-busy', 'true');
    if (next === 'kunta') {
      data = await load();
      if (mine !== seq) return;
      if (!data) {
        fieldset.removeAttribute('aria-busy');
        input('pno').checked = true;
        error.textContent = t('level.loadError');
        error.hidden = false;
        return;
      }
    }
    level = next;
    await options.onChange(level, data);
    if (mine !== seq) return;
    fieldset.removeAttribute('aria-busy');
    options.announce(t('level.now', { level: t(`level.${level}`) }));
  }

  // The only inputs are the two radio buttons, whose values are the levels.
  fieldset.addEventListener('change', (e) => {
    void set((e.target as HTMLInputElement).value as Level);
  });

  return { level: () => level, set };
}
