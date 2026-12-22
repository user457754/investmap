// Finnish texts of the municipality data in "Tietoa aineistosta": the names of its tables and the
// explanations of where the data comes from and what it counts. They load with that view, not at
// start-up, and are added to `t()` there. A future en-kunta-about.ts must have exactly these keys.

export const fiKuntaAbout = {
  'source.13mx': 'Osakeasuntojen hinnat kunnittain, vuosittain',
  'source.14ww': 'Tulotaso ja tuloerot alueittain',
  'source.13ex': 'Tietoon tulleet rikokset tekokunnan mukaan',
  'source.142h': 'Kuntien avainluvut',
  'source.14wx': 'Väestöennuste: väestö iän ja sukupuolen mukaan alueittain',
  'about.kunta.heading': 'Kunnat',
  'about.kunta.shapes':
    'Kuntien rajat on koottu postinumeroalueista: kunta on sen postinumeroalueiden yhdistelmä.',
  'about.kunta.figures':
    'Kuntien luvut ovat Tilastokeskuksen kunnittain julkaisemia lukuja. Niitä ei ole laskettu postinumeroalueiden luvuista.',
  'about.kunta.crimePlace':
    'Rikokset lasketaan tekokunnan mukaan eli siinä kunnassa, jossa rikos tapahtui, eikä asukkaiden kotikunnassa. Siksi luku voi olla suuri esimerkiksi keskuskaupungeissa ja matkailukunnissa.',
  'about.kunta.crimeKind': 'Rikoksiin lasketaan vain rikoslain rikokset, ei rikkomuksia.',
  'about.kunta.rates':
    'Nettomuutto ja rikokset 1 000 asukasta kohden on laskettu saman vuoden lopun väkiluvusta.',
  'about.kunta.shared':
    'Espoon ja Kauniaisten neljännesvuosittaiset hinnat ja vuokrat julkaistaan yhtenä lukuna, joka näytetään molemmille kunnille.',
} as const;
