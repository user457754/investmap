// The outline of the places that meet every condition when one is a distance. A zone is cut
// into pieces by band, area and tile, and a map filter sees one piece at a time, so the edge is
// worked out from pixels: the zones are filled on a canvas that keeps what every layer covers, and
// the met pixels with an unmet one within the line's width are the edge. The canvas is north up
// over the bounds in view, so it also fits a turned or tilted map.

import type { Map as MapLibreMap } from 'maplibre-gl';

import { beforeId, OUTLINE_COLOUR, OUTLINE_WIDTH, withinId } from '../distance-layers/style.ts';
import {
  edgePixels,
  frame,
  metPixels,
  paintPixels,
  pieceFilter,
  type OutlineMode,
  type ZoneOutline,
} from './edge.ts';

/** The outline's source and layer in the map's style. */
export const EDGE = 'cond-edge';

/** Canvas pixels per screen pixel at most; more costs time and shows no difference. */
const MAX_RATIO = 2;

/** A zone piece's shape: its rings, or those of each of its parts. */
type ZoneGeometry =
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] };

export function createOutline(map: MapLibreMap): ZoneOutline {
  let mode: OutlineMode | null = null;
  let wanted = '';
  let drawn = '';

  function remove(): void {
    drawn = '';
    if (map.getLayer(EDGE)) map.removeLayer(EDGE);
    if (map.getSource(EDGE)) map.removeSource(EDGE);
  }

  /** Draws the outline of the view, unless it is the one already drawn. */
  function draw(): void {
    if (!mode) return;
    const { distances, allMet, level } = mode;
    const layers = Object.entries(distances).map(([id, km]) => ({ fill: withinId(id), km }));
    // A layer still loading makes the map idle again when it is there.
    if (!layers.every(({ fill }) => map.getLayer(fill))) return;
    const screen = map.getCanvas();
    const { clientWidth: w, clientHeight: h } = screen;
    const ratio = Math.min(MAX_RATIO, devicePixelRatio);
    const { lng, lat } = map.getCenter();
    const zoom = map.getZoom();
    const view = [lng, lat, zoom, map.getBearing(), map.getPitch(), w, h, ratio].join();
    if (view === drawn) return;
    remove();
    drawn = view;
    if (allMet.length === 0) return;

    const bounds = map.getBounds();
    const box = {
      west: bounds.getWest(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      north: bounds.getNorth(),
    };
    const { width, height, share, at } = frame(box, 512 * 2 ** zoom * ratio);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    // A little beyond the screen, so a neighbour just outside it doesn't count as unmet.
    const m = 2 * OUTLINE_WIDTH;
    const found = layers.every(({ fill, km }, k) => {
      const pieces = map.queryRenderedFeatures(
        [
          [-m, -m],
          [w + m, h + m],
        ],
        { layers: [fill], ...(k === 0 ? { filter: pieceFilter(km, allMet, level) } : {}) },
      );
      if (pieces.length === 0) return false;
      ctx.beginPath();
      for (const piece of pieces) {
        const { type, coordinates } = piece.geometry as ZoneGeometry;
        const polygons = type === 'Polygon' ? [coordinates] : coordinates;
        for (const ring of polygons.flat()) {
          ring.forEach(([lon = 0, la = 0], i) => {
            const [x, y] = at(lon, la);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
        }
      }
      // One fill for all pieces, so there are no seams (their rings are closed already); each
      // further layer keeps what it covers.
      ctx.globalCompositeOperation = k === 0 ? 'source-over' : 'destination-in';
      ctx.fill();
      return true;
    });
    if (!found) return;

    const image = ctx.getImageData(0, 0, width, height);
    const px = new Int32Array(image.data.buffer);
    const line = Math.max(1, Math.round(OUTLINE_WIDTH * ratio * share));
    const edge = edgePixels(metPixels(px), width, line);
    // One pixel of the outline's colour, copied as a whole.
    ctx.globalCompositeOperation = 'copy';
    ctx.fillStyle = OUTLINE_COLOUR;
    ctx.fillRect(0, 0, 1, 1);
    const colour = new Int32Array(ctx.getImageData(0, 0, 1, 1).data.buffer)[0] ?? 0;
    paintPixels(px, edge, colour);
    ctx.putImageData(image, 0, 0);

    map.addSource(EDGE, {
      type: 'canvas',
      canvas,
      animate: false,
      coordinates: [
        [box.west, box.north],
        [box.east, box.north],
        [box.east, box.south],
        [box.west, box.south],
      ],
    });
    map.addLayer(
      { id: EDGE, type: 'raster', source: EDGE, paint: { 'raster-fade-duration': 0 } },
      beforeId(map.getStyle().layers, 'outline'),
    );
  }

  return {
    set(next) {
      const key = next ? JSON.stringify(next) : '';
      if (key === wanted) return;
      wanted = key;
      remove();
      if (next && !mode) map.on('idle', draw);
      if (!next) map.off('idle', draw);
      mode = next;
    },
  };
}
