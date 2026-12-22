// The Statistics Finland tables the ETL uses. Only these are fetched.

export interface TableEntry {
  /** Table id as it starts the table title, e.g. `13mu`. */
  id: string;
  /** PxWeb database, e.g. `StatFin`. */
  database: string;
  /** Subject folder inside the database; empty for databases whose folders are years. */
  folder: string;
  /**
   * For databases whose folders are years: the table is read from the latest year folder.
   * `publication` (Paavo): the latest publication year. `areaDivision` (municipal key figures):
   * the latest area-division year, which must equal the geometry vintage.
   */
  yearFolder?: 'publication' | 'areaDivision';
  /**
   * The file name, with `{year}` for the year folder, for a table whose title does not start
   * with `<id> -- `. Without it the table is matched by its title.
   */
  file?: string;
}

/** The archive database where Statistics Finland moves discontinued StatFin tables. */
export const ARCHIVE_DATABASE = 'StatFin_Passiivi';

const PAAVO_DATABASE = 'Postinumeroalueittainen_avoin_tieto';
const KEY_FIGURES_DATABASE = 'Kuntien_avainluvut';

const statfin = (id: string, folder: string): TableEntry => ({ id, database: 'StatFin', folder });
const paavo = (id: string): TableEntry => ({
  id,
  database: PAAVO_DATABASE,
  folder: '',
  yearFolder: 'publication',
});

export const TABLES: readonly TableEntry[] = [
  statfin('13mu', 'ashi'), // dwelling prices by postal code, yearly
  statfin('15is', 'ashi'), // dwelling prices by region, quarterly
  statfin('15fa', 'asvu'), // rents by region
  statfin('13mx', 'ashi'), // dwelling prices by municipality, yearly
  statfin('14ww', 'tjt'), // income by municipality, yearly
  statfin('13ex', 'rpk'), // reported crimes by municipality, yearly
  statfin('14wx', 'vaenn'), // population projection by municipality
  // Municipal key figures, time series. The folder's 142h title belongs to another table
  // (Alueaikasarjat), so this one is matched by its file name.
  {
    id: '142h',
    database: KEY_FIGURES_DATABASE,
    folder: '',
    yearFolder: 'areaDivision',
    file: '142h_al{year}_ka_as.px',
  },
  paavo('12ey'),
  paavo('12f1'),
  paavo('12f2'),
  paavo('12f4'),
];
