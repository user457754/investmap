// Finnish texts of the building data in "Tietoa aineistosta": its source, what the figures count and
// the register's gaps. They load with that view, not at start-up. Parameters are written as {name}.
// A future en-buildings-about.ts must have exactly these keys.

import { format, type Params } from './index.ts';

export const fiBuildingsAbout = {
  'about.buildings.heading': 'Rakennustiedot',
  'about.buildings.source':
    'Rakennetun ympäristön tietojärjestelmä Ryhti, Suomen ympäristökeskus (Syke), aineisto {date}. Alueiden luvut on laskettu tällä sivustolla yksittäisten rakennusten ja rakennuslupien tiedoista.',
  'about.buildings.licence': 'Rakennustiedot: Suomen ympäristökeskus, lisenssi CC BY 4.0.',
  'about.buildings.release': 'Rakennusaineiston julkaisu {tag}',
  'about.buildings.countsHeading': 'Mitä rakennusluvut kertovat',
  'about.buildings.counts.types':
    'Mukana ovat vain pientalot ja kerrostalot. Aineisto ei erottele rivitaloja omakotitaloista, joten rivitalot ovat mukana pientaloissa.',
  'about.buildings.counts.place':
    'Rakennus lasketaan siihen postinumeroalueeseen, jossa se sijaitsee kartalla, ei sen osoitteen postinumeron mukaan.',
  'about.buildings.counts.snapshot':
    'Rakennuskannan luvut, kuten mediaanirakennusvuosi, kuvaavat tilannetta aineiston päivänä {date}. Ne eivät ole vuoden keskiarvoja.',
  'about.buildings.limitsHeading': 'Rakennustietojen rajoitukset',
  'about.buildings.limit.unknown':
    'Rakennuksen valmistumisvuosi tai lämmitystapa puuttuu joskus. Tällaisten rakennusten asunnot jätetään pois niistä osuuksista, joihin tietoa tarvittaisiin.',
  'about.buildings.limit.permits':
    'Rakennuslupa voi raueta ilman, että siitä jää merkintää. Siksi luvitetuiksi lasketaan vain asunnot, joiden lupa on myönnetty viimeisten 24 kuukauden aikana.',
  'about.buildings.limit.started':
    'Valmistunutta rakennusta ei aina merkitä valmiiksi. Siksi rakenteilla oleviksi lasketaan vain asunnot, joiden rakentaminen on alkanut viimeisten 5 vuoden aikana.',
  'about.buildings.limit.quality': 'Rekisterin tietojen laatu vaihtelee kunnittain.',
} as const;

export type BuildingsMessageId = keyof typeof fiBuildingsAbout;

/** Returns the building data's message with `{name}` placeholders replaced. */
export function tb(id: BuildingsMessageId, params: Params = {}): string {
  return format(fiBuildingsAbout[id], params);
}
