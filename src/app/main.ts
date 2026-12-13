// Entry point: checks WebGL, loads the manifest and the basemap style, then shows the map.

import './app.css';

import { LANG, t } from '../i18n/index.ts';
import { areaLookup, loadManifest, tilesUrl } from './data.ts';
import { createDetailsPanel } from './details.ts';
import { createMap, loadBasemapStyle } from './map.ts';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from the page`);
  return el;
}

function hasWebgl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

async function start(): Promise<void> {
  document.documentElement.lang = LANG;
  document.title = t('page.title');
  const container = byId('map');
  const status = byId('status');
  container.setAttribute('aria-label', t('map.label'));
  status.textContent = t('map.loading');

  if (!hasWebgl()) {
    container.hidden = true;
    status.textContent = t('map.noWebgl');
    return;
  }

  const [manifest, basemap] = await Promise.all([
    loadManifest().catch(() => null),
    loadBasemapStyle(),
  ]);
  if (!manifest) {
    status.textContent = t('map.dataError');
    return;
  }

  let clickSeq = 0;
  const details = createDetailsPanel(() => {
    clickSeq++;
    areaMap.select(null);
    details.hide();
  });

  const areaMap = createMap({
    container,
    basemap,
    tilesUrl: tilesUrl(manifest),
    vintage: manifest.areaVintage,
    onAreaClick: (code, featureId) => {
      const seq = ++clickSeq;
      areaMap.select(code === null ? null : featureId);
      if (code === null) {
        details.hide();
        return;
      }
      areaLookup(manifest).then(
        (lookup) => {
          if (seq !== clickSeq) return; // a later click won
          const area = lookup(code);
          if (area) details.show(area);
          else details.showUnknown(code);
        },
        () => {
          if (seq === clickSeq) status.textContent = t('map.dataError');
        },
      );
    },
  });

  status.textContent = basemap ? t('map.hint') : `${t('map.basemapUnavailable')} ${t('map.hint')}`;

  // Browser tests need the map instance; it is exposed only when the page is opened with ?e2e.
  if (new URLSearchParams(location.search).has('e2e')) {
    (window as unknown as { __investmap: unknown }).__investmap = {
      map: areaMap.map,
      basemap: basemap !== null,
    };
  }
}

void start();
