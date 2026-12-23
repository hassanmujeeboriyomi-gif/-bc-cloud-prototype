import { getUser, verifyRequestOrigin } from '@netlify/identity';
import { getDb } from '../../db';
import { clients } from '../../db/schema';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export function respondToError(error: unknown, operation: string) {
  if (error instanceof HttpError) return json({ error: error.message }, error.status);
  console.error(`BC_Cloud ${operation} failed`);
  return json({ error: 'The workspace could not complete this request. Please try again.' }, 503);
}

export function requireSameOrigin(request: Request) {
  try {
    verifyRequestOrigin(request);
  } catch {
    throw new HttpError(403, 'The request must come from the BC_Cloud portal.');
  }
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function checkedId(value: string | undefined) {
  if (!value || !uuidPattern.test(value)) throw new HttpError(404, 'This entry was not found.');
  return value;
}

export async function requireViewer() {
  const user = await getUser();
  if (!user?.email || !user.id || !user.confirmedAt || !uuidPattern.test(user.id)) {
    throw new HttpError(401, 'Sign in with a confirmed email to continue.');
  }
  const profile = { id: user.id, email: user.email, name: user.name?.trim().slice(0, 100) || user.email };
  const [stored] = await getDb().insert(clients).values(profile)
    .onConflictDoUpdate({ target: clients.id, set: { email: profile.email, name: profile.name } }).returning();
  if (stored.suspended) throw new HttpError(403, 'Access to this workspace has been paused.');
  return { ...stored, admin: user.roles?.includes('bc_admin') === true };
}

export type Viewer = Awaited<ReturnType<typeof requireViewer>>;
export function requireAdmin(viewer: Viewer) {
  if (!viewer.admin) throw new HttpError(403, 'This action requires administrator access.');
}

export async function objectBody(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    throw new HttpError(415, 'Send the form as JSON.');
  }
  const body = await request.text();
  if (body.length > 24_000) throw new HttpError(413, 'This form is too large.');
  let value: unknown;
  try { value = JSON.parse(body); } catch { throw new HttpError(400, 'This form could not be read.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'This form could not be read.');
  }
  return value as Record<string, unknown>;
}

export function boundedText(value: unknown, field: string, min: number, max: number) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < min || text.length > max || typeof value !== 'string' || text.includes('\0')) {
    throw new HttpError(400, min ? `${field} must contain ${min} to ${max} characters.` : `${field} must be at most ${max} characters.`);
  }
  return text;
}
