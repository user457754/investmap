// What the overlay needs to know of one distance layer, besides its id and distance range
// (src/core/distance-layers.ts): its tiles' layer names, how its places look, which properties
// the popup and the list show, its attribution and its texts. Each layer's definition is a module
// of its own (shops.ts, schools.ts, daycares.ts, rail.ts), loaded with the overlay.

export interface DistanceLayerTexts {
  /** Next to the switch while the layer's tiles load. */
  loading: string;
  /** Label of the distance control. */
  distance: string;
  /** The distance as the control's value text, e.g. "7 km". */
  km(km: number): string;
  /** The layer's part of the legend line, e.g. "ruokakauppa alle 5 km". */
  within(km: number): string;
  /** Title of the list of places in view, without and with its count. */
  list: string;
  listCount(count: number): string;
  listMore(shown: number, total: number): string;
  /** The list when the view is too far out for single places. */
  zoomIn: string;
  none: string;
  /** Read out when the list is open and its count changes. */
  countAnnounce(count: number): string;
  /** A place without a name. */
  unnamed: string;
  /** The data credit under the popup's text; `source` is the place's own source, if it has one. */
  credit(source: string | null): string;
  /** The popup's close button. */
  close: string;
}

/** The shape of a layer's dots, so that layers differ by more than colour. */
export type DotShape =
  'circle' | 'square' | 'diamond' | 'triangle' | 'plus' | 'triangle-down' | 'star' | 'bar';

export interface DistanceLayer {
  id: string;
  /**
   * Names of the zone polygons' and the places' layers inside the tiles; the data manifest names
   * the zones' when the layer shares its tiles.
   */
  zonesLayer: string;
  pointsLayer: string;
  /** Lowest zoom of the places in the tiles, and of the list of places in view. */
  dotMinZoom: number;
  listMinZoom: number;
  dotShape: DotShape;
  dotColour: string;
  /** HTML attribution of the tiles' source; only fixed text and links. */
  attribution: string;
  /** The place property that identifies a place within the layer. */
  idField: string;
  /** The place property shown as the title in the popup and the list, and the one below it. */
  titleField: string;
  detailField?: string;
  /** What every place of the layer is, for the popup, when no property says it. */
  kind?: string;
  texts: DistanceLayerTexts;
}
