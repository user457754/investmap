// The conditions' code as the app uses it, loaded with the first condition: the cards in the panel,
// the distance layers, and the fading and the outline on the map.

import type { Map as MapLibreMap } from 'maplibre-gl';

import type { Level } from '../core/level.ts';
import { createCards, type CardsOptions, type CardsState } from './cards.ts';
import { createConditions, type ConditionsResult } from './conditions.ts';
import { createLayers, type LayersOptions } from './layers.ts';
import { createOutline } from './outline.ts';

export { newCondition } from '../core/filter-edits.ts';

export interface ViewState extends CardsState {
  level: Level;
  /** The areas' feature ids in area index order. */
  ids: readonly number[];
}

export interface ConditionsView {
  /** Shows the conditions in the panel, and loads or hides the distance layers. */
  list(state: ViewState): void;
  /** Draws the conditions on the map. */
  draw(state: ViewState): ConditionsResult;
  /** The area panel's lines about area `i`, for the conditions drawn last. */
  rows(i: number): [string, string][];
  /** Opens the card of a condition, or closes the open one with null. */
  open(key: string | null, options?: { focus?: boolean }): void;
}

export function createConditionsView(
  options: Omit<CardsOptions, 'controls'> & Omit<LayersOptions, 'onBusy'> & { map: MapLibreMap },
): ConditionsView {
  const { map } = options;
  const conditions = createConditions({ map, zoneOutline: createOutline(map) });
  const layers = createLayers({ ...options, onBusy: (id, busy) => cards.busy(id, busy) });
  const cards = createCards({ ...options, controls: (id) => layers.controls(id) });
  return {
    list(state) {
      cards.render(state);
      layers.sync(state.layers);
    },
    draw: (state) => conditions.render(state),
    rows: (i) => conditions.rows(i),
    open: (key, how) => cards.open(key, how),
  };
}
