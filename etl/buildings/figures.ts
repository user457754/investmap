// The building figures per postal code area: which buildings and permits count, and how each
// figure is calculated from them. Buildings and permits are added one at a time, already placed in
// an area (or not), so the 3.8 M rows of the package never have to be held in memory.
import { LEFT_OUT_LIFE_CYCLES, PLANNED, RESIDENTIAL_PURPOSES, STARTED } from './codes.ts';

/** An area with fewer counted dwellings than this has no stock values and no supply share. */
export const MIN_DWELLINGS = 10;
/** A stock figure needs its value known for at least this share of the area's dwellings. */
export const MIN_KNOWN_SHARE = 0.5;
/** Unstarted permits count when decided within this many months before the package date. */
export const PERMIT_MONTHS = 24;
/** Started permits count when started within this many years before the package date. */
export const STARTED_YEARS = 5;
/** Completion years before this are placeholders, and so unknown. */
export const FIRST_YEAR = 1800;
/** "Valmistuneet asunnot" starts in this year. */
export const FIRST_COMPLETION_YEAR = 2010;

/** One row of the building package, with its code values already parsed. */
export interface BuildingInput {
  /** The postal code area, or null when the point is in none. */
  area: string | null;
  municipality: string;
  mainPurpose: string | null;
  lifeCycle: string | null;
  /** `YYYY/MM/DD` or empty. */
  completionDate: string;
  /** Empty when the building is not demolished. */
  demolitionDate: string;
  apartments: number;
  heating: string | null;
}

/** One permit-phase building, placed. */
export interface PermitInput {
  area: string | null;
  municipality: string | null;
  status: typeof PLANNED | typeof STARTED;
  /** `YYYY-MM-DD` or null. */
  decisionDate: string | null;
  startDate: string | null;
  expiryDate: string | null;
  apartments: number | null;
}

/** The figures of one area. A null value is missing. */
export interface AreaFigures {
  dwellings: number;
  yearMedian: number | null;
  built2000Share: number | null;
  builtPre1970Share: number | null;
  districtHeatingShare: number | null;
  /** Completed dwellings per year, from 2010 to the last full year; empty without dwellings. */
  completed: Record<number, number>;
  underConstruction: number;
  permitted: number;
  supplyShare: number | null;
}

/** Counts per municipality code for the summary. */
export type ByMunicipality = Record<string, number>;

export interface FigureReport {
  /** Counted (residential, in use) buildings and their dwellings. */
  buildings: number;
  dwellings: number;
  unplacedBuildings: ByMunicipality;
  unplacedDwellings: number;
  /** Counted dwellings whose completion year is unknown or a placeholder. */
  unknownYearDwellings: ByMunicipality;
  unknownHeatingDwellings: ByMunicipality;
  /** Started permits left out because they started more than 5 years ago. */
  staleStartedPermits: ByMunicipality;
  /** Permits that do not count for another reason: expired, too old, or without a date. */
  leftOutPermits: number;
  unplacedPermits: number;
}

interface Stock {
  dwellings: number;
  /** Dwellings per known completion year. */
  years: Map<number, number>;
  knownHeating: number;
  districtHeating: number;
  underConstruction: number;
  permitted: number;
}

const DISTRICT = '01';

/** `YYYY-MM-DD` of a `Last-Modified` header, in UTC. */
export function packageDateOf(lastModified: string): string {
  const time = Date.parse(lastModified);
  if (Number.isNaN(time)) throw new Error(`bad Last-Modified ${JSON.stringify(lastModified)}`);
  return new Date(time).toISOString().slice(0, 10);
}

/** The date `months` months before `date` (`YYYY-MM-DD`), clamped to the month's last day. */
export function monthsBefore(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) - months;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(d, last))).toISOString().slice(0, 10);
}

/**
 * The completion year of a package date `YYYY/MM/DD`, or null when it is empty, malformed, a
 * placeholder before 1800 or after the package date.
 */
export function completionYear(value: string, packageDate: string): number | null {
  const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  if (year < FIRST_YEAR) return null;
  if (`${match[1]}-${match[2]}-${match[3]}` > packageDate) return null;
  return year;
}

/** Whether a building is a residential building in use, so its dwellings count. */
export function countsInStock(building: BuildingInput): boolean {
  if (building.mainPurpose === null || !RESIDENTIAL_PURPOSES.has(building.mainPurpose))
    return false;
  if (building.demolitionDate !== '') return false;
  return building.lifeCycle === null || !LEFT_OUT_LIFE_CYCLES.has(building.lifeCycle);
}

const bump = (counts: ByMunicipality, key: string | null, by = 1): void => {
  const k = key ?? '';
  counts[k] = (counts[k] ?? 0) + by;
};

const round1 = (value: number): number => Math.round(value * 10) / 10;

/** The median of the year counts, each dwelling once; the mean of the two middles when even. */
function weightedMedian(years: Map<number, number>, total: number): number {
  const sorted = [...years].sort((a, b) => a[0] - b[0]);
  const at = (position: number): number => {
    let seen = 0;
    for (const [year, count] of sorted) {
      seen += count;
      if (seen >= position) return year;
    }
    throw new Error('median position past the last year');
  };
  const low = at(Math.floor((total + 1) / 2));
  const high = at(Math.floor(total / 2) + 1);
  return Math.round((low + high) / 2);
}

export class FigureBuilder {
  readonly packageDate: string;
  private readonly lastFullYear: number;
  private readonly permitCutoff: string;
  private readonly startedCutoff: string;
  private readonly areas = new Map<string, Stock>();
  readonly report: FigureReport = {
    buildings: 0,
    dwellings: 0,
    unplacedBuildings: {},
    unplacedDwellings: 0,
    unknownYearDwellings: {},
    unknownHeatingDwellings: {},
    staleStartedPermits: {},
    leftOutPermits: 0,
    unplacedPermits: 0,
  };

  /** `packageDate` is `YYYY-MM-DD`, the date of the stock figures. */
  constructor(packageDate: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(packageDate))
      throw new Error(`bad package date ${packageDate}`);
    this.packageDate = packageDate;
    this.lastFullYear = Number(packageDate.slice(0, 4)) - 1;
    this.permitCutoff = monthsBefore(packageDate, PERMIT_MONTHS);
    this.startedCutoff = monthsBefore(packageDate, STARTED_YEARS * 12);
  }

  private stock(area: string): Stock {
    let stock = this.areas.get(area);
    if (stock === undefined) {
      stock = {
        dwellings: 0,
        years: new Map(),
        knownHeating: 0,
        districtHeating: 0,
        underConstruction: 0,
        permitted: 0,
      };
      this.areas.set(area, stock);
    }
    return stock;
  }

  addBuilding(building: BuildingInput): void {
    if (!countsInStock(building)) return;
    const dwellings = building.apartments;
    this.report.buildings += 1;
    this.report.dwellings += dwellings;
    if (building.area === null) {
      bump(this.report.unplacedBuildings, building.municipality);
      this.report.unplacedDwellings += dwellings;
      return;
    }
    if (dwellings === 0) return;
    const stock = this.stock(building.area);
    stock.dwellings += dwellings;
    const year = completionYear(building.completionDate, this.packageDate);
    if (year === null) bump(this.report.unknownYearDwellings, building.municipality, dwellings);
    else stock.years.set(year, (stock.years.get(year) ?? 0) + dwellings);
    if (building.heating === null) {
      bump(this.report.unknownHeatingDwellings, building.municipality, dwellings);
    } else {
      stock.knownHeating += dwellings;
      if (building.heating === DISTRICT) stock.districtHeating += dwellings;
    }
  }

  addPermit(permit: PermitInput): void {
    if (permit.expiryDate !== null && permit.expiryDate < this.packageDate) {
      this.report.leftOutPermits += 1;
      return;
    }
    let counts: 'underConstruction' | 'permitted';
    if (permit.status === STARTED) {
      const date = permit.startDate ?? permit.decisionDate;
      if (date === null) {
        this.report.leftOutPermits += 1;
        return;
      }
      if (date < this.startedCutoff) {
        bump(this.report.staleStartedPermits, permit.municipality);
        return;
      }
      counts = 'underConstruction';
    } else {
      if (permit.decisionDate === null || permit.decisionDate < this.permitCutoff) {
        this.report.leftOutPermits += 1;
        return;
      }
      counts = 'permitted';
    }
    if (permit.area === null) {
      this.report.unplacedPermits += 1;
      return;
    }
    this.stock(permit.area)[counts] += permit.apartments ?? 0;
  }

  /** The figures of every area that has dwellings or counted permits. */
  figures(): Map<string, AreaFigures> {
    const out = new Map<string, AreaFigures>();
    for (const [area, stock] of [...this.areas].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      out.set(area, this.areaFigures(stock));
    }
    return out;
  }

  private areaFigures(stock: Stock): AreaFigures {
    const { dwellings } = stock;
    const enough = dwellings >= MIN_DWELLINGS;
    let knownYear = 0;
    let since2000 = 0;
    let before1970 = 0;
    for (const [year, count] of stock.years) {
      knownYear += count;
      if (year >= 2000) since2000 += count;
      if (year < 1970) before1970 += count;
    }
    const ageKnown = enough && knownYear > 0 && knownYear >= dwellings * MIN_KNOWN_SHARE;
    const heatKnown =
      enough && stock.knownHeating > 0 && stock.knownHeating >= dwellings * MIN_KNOWN_SHARE;
    const completed: Record<number, number> = {};
    if (dwellings > 0) {
      for (let year = FIRST_COMPLETION_YEAR; year <= this.lastFullYear; year++) {
        completed[year] = stock.years.get(year) ?? 0;
      }
    }
    return {
      dwellings,
      yearMedian: ageKnown ? weightedMedian(stock.years, knownYear) : null,
      built2000Share: ageKnown ? round1((100 * since2000) / knownYear) : null,
      builtPre1970Share: ageKnown ? round1((100 * before1970) / knownYear) : null,
      districtHeatingShare: heatKnown
        ? round1((100 * stock.districtHeating) / stock.knownHeating)
        : null,
      completed,
      underConstruction: stock.underConstruction,
      permitted: stock.permitted,
      supplyShare: enough
        ? round1((100 * (stock.underConstruction + stock.permitted)) / dwellings)
        : null,
    };
  }
}
