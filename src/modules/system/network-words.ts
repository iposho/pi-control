/** Как назвать устройство в списке: своё имя, имя из сети, «роутер» или ничего. */
export function neighborName(device: {label: string | null; name: string | null; isGateway: boolean}): string | null {
  return device.label ?? device.name ?? (device.isGateway ? 'роутер' : null);
}

/** Средняя скорость загрузки по замерам; null — замеров нет. */
export function averageDownload(results: {downloadMbit: number}[]): number | null {
  if (results.length === 0) return null;
  return Math.round((results.reduce((sum, result) => sum + result.downloadMbit, 0) / results.length) * 10) / 10;
}
