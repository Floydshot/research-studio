import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import shoppingRecommendations from '../client/shopping-recommendations.js';

const { updateStoredRatings } = shoppingRecommendations;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function readRatings(path) {
  try {
    const ratings = JSON.parse(readFileSync(path, 'utf8'));
    if (!isRecord(ratings)) throw new Error('Expected an object of saved Shopping recommendations.');
    return ratings;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

function writeJson(path, value, indent) {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(value, null, indent) + '\n');
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

const [action, input = action === 'stage' ? '_site/data.json' : 'data.json', sidecar = 'shopping-ratings.json', ...extra] = process.argv.slice(2);
if (!['record', 'stage'].includes(action) || extra.length || resolve(input) === resolve(sidecar)) {
  throw new Error('Usage: node scripts/record-shopping-recommendations.mjs {record|stage} [snapshot] [ratings]');
}
if (action === 'stage' && resolve(input) === resolve('data.json')) {
  throw new Error('Copy data.json to a staging path before adding Shopping recommendations.');
}

const payload = JSON.parse(readFileSync(input, 'utf8'));
if (payload?.schema_version !== 1 || !Array.isArray(payload.portfolios)) {
  throw new Error('Expected a schema version 1 market-data snapshot.');
}
const updated = updateStoredRatings(payload, readRatings(sidecar));
const ratings = Object.fromEntries(Object.keys(updated).sort().map(ticker => [ticker, updated[ticker]]));

if (action === 'record') writeJson(sidecar, ratings, 2);
else writeJson(input, { ...payload, shopping_ratings: ratings });
