// The legend line of the distance layers: what the bright area means. The dimming of the layers
// stacks, so with several on only the places within every layer's distance stay bright, and one
// sentence joins them. Pure, so it can be tested without a map.

import { ts } from '../i18n/fi-shops.ts';

/** The sentence for the layers that are on, from their parts such as "lukio alle 10 km". */
export function legendLine(parts: readonly string[]): string {
  const last = parts.at(-1) ?? '';
  const first = parts.slice(0, -1).join(', ');
  return ts('layers.legend', { places: first ? ts('layers.and', { first, last }) : last });
}
