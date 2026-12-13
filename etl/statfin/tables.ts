// The Statistics Finland tables the ETL uses. Only these are fetched.

export interface TableEntry {
  /** Table id as it starts the table title, e.g. `13mu`. */
  id: string;
  /** PxWeb database, e.g. `StatFin`. */
  database: string;
  /** Subject folder inside the database; empty for Paavo, whose folders are publication years. */
  folder: string;
  /** Paavo tables are read from the latest publication year folder of their database. */
  paavo: boolean;
}

/** The archive database where Statistics Finland moves discontinued StatFin tables. */
export const ARCHIVE_DATABASE = 'StatFin_Passiivi';

const PAAVO_DATABASE = 'Postinumeroalueittainen_avoin_tieto';

const statfin = (id: string, folder: string): TableEntry => ({
  id,
  database: 'StatFin',
  folder,
  paavo: false,
});
const paavo = (id: string): TableEntry => ({
  id,
  database: PAAVO_DATABASE,
  folder: '',
  paavo: true,
});

export const TABLES: readonly TableEntry[] = [
  statfin('13mu', 'ashi'), // dwelling prices by postal code, yearly
  statfin('15is', 'ashi'), // dwelling prices by region, quarterly
  statfin('15fa', 'asvu'), // rents by region
  paavo('12ey'),
  paavo('12f1'),
  paavo('12f2'),
  paavo('12f4'),
];
