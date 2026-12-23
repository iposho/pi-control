import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import express, {Router} from 'express';
import type {ExchangeRates, WeatherPlace} from '../../../src/api/client.ts';
import {sendError} from '../../errors.ts';
import type {RowReader} from '../climate/sensors.ts';
import type {ServerModule} from '../types.ts';
import {createWeatherSource, DEFAULT_PLACE, isPlace} from './weather.ts';
import type {WeatherSource} from './weather.ts';

const amount = (value: unknown): number | null => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

/** Строка таблицы exchange_rates → курсы для приложения. */
export function toRates(row: Record<string, unknown> | undefined): ExchangeRates {
  const rates: ExchangeRates = {at: null, source: null, currencies: [], cross: []};
  if (!row) return rates;
  rates.at = typeof row.timestamp === 'string' ? row.timestamp : null;
  rates.source = typeof row.source === 'string' ? row.source : null;
  const raw = typeof row.rates === 'object' && row.rates !== null ? (row.rates as Record<string, unknown>) : {};
  for (const [code, value] of Object.entries(raw)) {
    if (typeof value === 'object' && value !== null) {
      const buy = amount((value as Record<string, unknown>).buy);
      const sell = amount((value as Record<string, unknown>).sell);
      if (buy !== null && sell !== null) rates.currencies.push({code, buy, sell});
    } else {
      const cross = amount(value);
      if (cross !== null && /^[A-Z]{3}_[A-Z]{3}$/.test(code)) rates.cross.push({pair: code.replace('_', '/'), value: cross});
    }
  }
  const order = ['USD', 'EUR', 'RUB'];
  rates.currencies.sort((a, b) => (order.indexOf(a.code) + 99) % 99 - (order.indexOf(b.code) + 99) % 99);
  return rates;
}

export function createDailyModule(options: {
  readRows: RowReader;
  /** Где хранится выбранный город; null — только в памяти (тесты). */
  filePath: string | null;
  weather?: WeatherSource;
}): ServerModule {
  const weather = options.weather ?? createWeatherSource();
  let place: WeatherPlace = DEFAULT_PLACE;
  if (options.filePath) {
    try {
      const stored: unknown = JSON.parse(readFileSync(options.filePath, 'utf8'));
      if (isPlace(stored)) place = stored;
    } catch {
      // Файла ещё нет — остаётся город по умолчанию.
    }
  }

  return {
    id: 'daily',
    title: 'Сводка',
    createRouter() {
      const router = Router();
      router.use(express.json({limit: '4kb'}));

      /** GET /api/v1/daily/weather — погода сейчас и на пять дней */
      router.get('/weather', async (_req, res) => {
        try {
          const result = await weather.forecast(place);
          if (result) res.json(result);
          else sendError(res, 502, 'SERVER', 'Служба погоды ответила непонятно');
        } catch (error) {
          console.error('[daily] погода:', error instanceof Error ? error.message : error);
          sendError(res, 502, 'SERVER', 'Служба погоды недоступна');
        }
      });

      /** GET /api/v1/daily/places?query= — поиск города */
      router.get('/places', async (req, res) => {
        const query = typeof req.query.query === 'string' ? req.query.query.trim() : '';
        if (query.length < 2 || query.length > 60) return sendError(res, 400, 'BAD_REQUEST', 'Название города — от 2 до 60 символов');
        try {
          res.json(await weather.search(query));
        } catch (error) {
          console.error('[daily] поиск города:', error instanceof Error ? error.message : error);
          sendError(res, 502, 'SERVER', 'Поиск городов недоступен');
        }
      });

      /** PUT /api/v1/daily/place — выбрать город; он общий для всех пользователей */
      router.put('/place', (req, res) => {
        const body: unknown = req.body;
        if (!isPlace(body)) return sendError(res, 400, 'BAD_REQUEST', 'Некорректный город');
        place = {name: body.name.trim(), country: body.country, latitude: body.latitude, longitude: body.longitude};
        if (options.filePath) {
          try {
            mkdirSync(path.dirname(options.filePath), {recursive: true});
            writeFileSync(options.filePath, JSON.stringify(place));
          } catch (error) {
            console.error('[daily] город не сохранён:', error);
          }
        }
        res.json({ok: true, message: `Город: ${place.name}`});
      });

      /** GET /api/v1/daily/rates — последние курсы валют из базы */
      router.get('/rates', async (_req, res) => {
        try {
          const rows = await options.readRows('exchange_rates', {select: '*', order: 'timestamp.desc', limit: '1'});
          res.json(toRates(rows[0]));
        } catch (error) {
          console.error('[daily] курсы:', error instanceof Error ? error.message : error);
          sendError(res, 502, 'SERVER', 'Курсы валют недоступны');
        }
      });

      return router;
    },
  };
}
