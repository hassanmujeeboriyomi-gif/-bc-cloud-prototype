import { drizzle } from 'drizzle-orm/netlify-db';
import * as schema from './schema';

let database: ReturnType<typeof connect> | undefined;
function connect() {
  return drizzle({ schema });
}

export function getDb() {
  return database ??= connect();
}
