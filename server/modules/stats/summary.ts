import type {
  ClimateSensor,
  DeviceStats,
  EnergySummary,
  HomeSummary,
  KettleState,
  MediaDevices,
  SocketsSummary,
} from '../../../src/api/client.ts';

export interface SummaryReaders {
  climate?: () => Promise<ClimateSensor[]>;
  energy?: () => EnergySummary | null;
  sockets?: () => SocketsSummary | null;
  media?: () => Promise<MediaDevices | null>;
  kettle?: () => Promise<KettleState>;
  stats?: (days: number) => DeviceStats;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Собирает сводку по дому; сбой одного раздела не ломает остальные. */
export async function buildHomeSummary(
  readers: SummaryReaders,
  days: number,
  now: () => Date = () => new Date()
): Promise<HomeSummary> {
  const errors: string[] = [];
  const take = async <T>(name: string, read: (() => T | Promise<T>) | undefined): Promise<T | null> => {
    if (!read) return null;
    try {
      return await read();
    } catch (error) {
      errors.push(`${name}: ${message(error)}`);
      return null;
    }
  };

  const [climate, energy, sockets, media, kettle] = await Promise.all([
    take('climate', readers.climate),
    take('energy', readers.energy),
    take('sockets', readers.sockets),
    take('media', readers.media),
    take('kettle', readers.kettle),
  ]);
  let stats: DeviceStats | null = null;
  try {
    stats = readers.stats ? readers.stats(days) : null;
  } catch (error) {
    errors.push(`stats: ${message(error)}`);
  }

  return {
    generatedAt: now().toISOString(),
    days,
    climate,
    energy,
    sockets,
    devices: {media, kettle, stats},
    errors,
  };
}
