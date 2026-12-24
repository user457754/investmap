// A distance layer: a set of places whose road distance zones the pipeline computes. The pipeline
// reads and filters the OpenStreetMap extract and builds the road graph once, then, for each
// layer in turn, joins its places to the roads, searches, rasterises and polygonises its zones.

import type { Loaded } from './load.ts';
import type { Asset } from './polygons.ts';

/** A place of a layer, in WGS84. */
export interface LayerPoint {
  lon: number;
  lat: number;
}

/** What every layer can read its places from: the loaded OpenStreetMap extract. */
export interface LayerContext {
  loaded: Loaded;
}

export interface Layer<P extends LayerPoint = LayerPoint> {
  /** The layer's id, as in the release and the app. */
  id: string;
  /** Its Finnish name. */
  label: string;
  /** The layer's places, in a fixed order, so two runs give the same assets. */
  points(ctx: LayerContext): P[];
  /** Problems with the places themselves, given the count of the locked release. */
  check(points: readonly P[], previous: number | undefined): string[];
  /** The name a reference point reports for its nearest place. */
  nameOf(point: P): string | undefined;
  /** Writes the places as the release asset `<dir>/<name>`. */
  write(dir: string, name: string, points: readonly P[]): Asset;
}
