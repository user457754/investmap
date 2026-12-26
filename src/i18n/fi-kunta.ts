// Finnish texts that only the Kunta level shows: its own statistic groups and statistics, and its
// notes. They load with the Kunta level's code, not at start-up, and are added to `t()` there. A
// future en-kunta.ts must have exactly these keys.

export const fiKunta = {
  'group.migration': 'Muuttoliike',
  'group.jobs': 'Työpaikat',
  'group.safety': 'Turvallisuus',
  'metric.pop_change': 'Väkiluvun muutos, %',
  'metric.pop_projection_change': 'Ennustettu väestönmuutos, %',
  'metric.net_migration_rate': 'Kuntien välinen nettomuutto / 1 000 asukasta',
  'metric.employment_rate': 'Työllisyysaste',
  'metric.crime_rate': 'Tietoon tulleet rikokset / 1 000 asukasta',
  'legend.crimeNote': 'Rikokset tekokunnan mukaan',
  'table.kuntaCode': 'Kuntanumero',
  'table.filterHintKunta': 'Kuntanumero tai kunta',
  'table.selectKunta': 'Valitse {name} ({code})',
  'help.crime':
    'Rikokset lasketaan kunnassa, jossa ne tapahtuivat, eikä asukkaiden kotikunnassa. Mukana ovat vain rikoslain rikokset, ei rikkomuksia.',
  'panel.sourceProjection': 'taulukko {table}, ennuste {base}–{period}',
  'panel.sharedFigure': 'Espoon ja Kauniaisten yhteinen luku',
  // The texts that count areas, in place of those without `.kunta`.
  'legend.noData.kunta': 'Ei tietoa ({count} kuntaa)',
  'legend.outside.kunta': 'Ei neljännesvuositietoa tällä aluetasolla ({count} kuntaa)',
  'table.count.kunta': '{shown} / {total} kuntaa',
} as const;
