// Finnish user interface texts. Every visible string of the app comes from here.
// Parameters are written as {name}. A future en.ts must have exactly these keys.

export const fi = {
  'page.title': 'Sijoituskartta – Suomen postinumeroalueet',
  'map.label': 'Postinumeroalueet kartalla',
  'map.loading': 'Ladataan karttaa…',
  'map.basemapUnavailable':
    'Taustakartta ei ole juuri nyt käytettävissä. Postinumeroalueet näkyvät ilman sitä.',
  'map.noWebgl':
    'Kartta tarvitsee selaimen WebGL-tuen, eikä se ole käytettävissä tässä selaimessa. Kokeile toista selainta tai laitetta.',
  'map.dataError': 'Karttatietoja ei voitu ladata. Yritä hetken päästä uudelleen.',
  'map.attribution': 'Postinumeroalueet {year}: Tilastokeskus',
  'map.licence': 'CC BY 4.0',
  'map.hint': 'Valitse alue napauttamalla tai klikkaamalla sitä.',
  'details.heading': 'Valittu alue',
  'details.postalCode': 'Postinumero',
  'details.name': 'Alue',
  'details.municipality': 'Kunta',
  'details.close': 'Sulje',
  'details.unknown': 'Alueen {code} tietoja ei löytynyt.',
} as const;
