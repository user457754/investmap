// What the overlay needs to know of one distance layer, besides its id and distance range
// (src/core/distance-layers.ts): its tiles' layer names, how its places look, which properties
// the popup and the list show, its attribution and its texts. Each layer's definition is a module
// of its own (shops.ts), loaded with the overlay.

export interface DistanceLayerTexts {
  /** Next to the switch while the layer's tiles load. */
  loading: string;
  /** Label of the distance control. */
  distance: string;
  /** The distance as the control's value text, e.g. "7 km". */
  km(km: number): string;
  /** The legend line: what the bright area means at this distance. */
  legend(km: number): string;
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
  /** The data credit under the popup's text. */
  credit: string;
  /** The popup's close button. */
  close: string;
}

export interface DistanceLayer {
  id: string;
  /** Names of the zone polygons' and the places' layers inside the tiles. */
  zonesLayer: string;
  pointsLayer: string;
  /** Lowest zoom of the places in the tiles, and of the list of places in view. */
  dotMinZoom: number;
  listMinZoom: number;
  dotColour: string;
  /** HTML attribution of the tiles' source; only fixed text and links. */
  attribution: string;
  /** The place property shown as the popup's title, and the one shown below it. */
  titleField: string;
  detailField?: string;
  texts: DistanceLayerTexts;
}
