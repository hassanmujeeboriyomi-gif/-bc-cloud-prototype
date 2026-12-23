import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import { getDb } from '../../db';
import { invoices, paymentAttempts } from '../../db/schema';
import { HttpError } from './http';

export function paymentKey(deployContext: string) {
  const key = process.env.PAYSTACK_SECRET_KEY;
  return key?.startsWith(deployContext === 'production' ? 'sk_live_' : 'sk_test_') ? key : undefined;
}

function requireKey(deployContext: string) {
  const key = paymentKey(deployContext);
  if (!key) throw new HttpError(503, 'Paystack checkout is unavailable in this environment.');
  return key;
}

export function isPaymentReference(value: unknown): value is string {
  return typeof value === 'string' && /^bc-[0-9a-f]{32}$/.test(value);
}

export function validPaystackSignature(body: string, signature: string | null, key: string) {
  if (!signature || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  const expected = createHmac('sha512', key).update(body, 'utf8').digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

async function paystackRequest(key: string, path: string, body?: Record<string, unknown>) {
  try {
    const response = await fetch(`https://api.paystack.co${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(12_000),
    });
    const result = await response.json();
    if (response.ok && result.status === true && result.data && typeof result.data === 'object') {
      return result.data as Record<string, unknown>;
    }
  } catch {
    // The user can retry without a checkout link being issued.
  }
  throw new HttpError(502, 'Paystack could not confirm this operation. Try again shortly.');
}

type Invoice = typeof invoices.$inferSelect;

export async function startCheckout(invoice: Invoice, email: string, origin: string, deployContext: string) {
  const key = requireKey(deployContext);
  const db = getDb();
  const reservation = await db.transaction(async (transaction) => {
    const [current] = await transaction.select().from(invoices).where(eq(invoices.id, invoice.id)).for('update');
    if (!current || current.status !== 'unpaid') throw new HttpError(409, 'This invoice has already been paid.');

    // An initialization without a published URL cannot have been opened by a client.
    await transaction.update(paymentAttempts).set({ status: 'failed' }).where(and(
      eq(paymentAttempts.invoiceId, current.id), eq(paymentAttempts.status, 'open'),
      isNull(paymentAttempts.checkoutUrl), lt(paymentAttempts.createdAt, sql`now() - interval '1 minute'`),
    ));
    const [existing] = await transaction.select().from(paymentAttempts).where(and(
      eq(paymentAttempts.invoiceId, current.id), eq(paymentAttempts.status, 'open'),
    ));
    if (existing) {
      if (!existing.checkoutUrl) throw new HttpError(409, 'Checkout is being prepared. Try again shortly.');
      return { reference: existing.reference, checkoutUrl: existing.checkoutUrl };
    }
    const reference = `bc-${randomUUID().replaceAll('-', '')}`;
    await transaction.insert(paymentAttempts).values({ reference, invoiceId: current.id });
    return { reference, checkoutUrl: null };
  });
  if (reservation.checkoutUrl) return { url: reservation.checkoutUrl };

  let url: string;
  try {
    const result = await paystackRequest(key, '/transaction/initialize', {
      amount: invoice.amount,
      currency: invoice.currency,
      email,
      reference: reservation.reference,
      callback_url: new URL('/portal/', origin).href,
    });
    if (typeof result.authorization_url !== 'string' || result.reference !== reservation.reference) {
      throw new HttpError(502, 'Paystack returned incomplete checkout information.');
    }
    const checkout = new URL(result.authorization_url);
    if (checkout.origin !== 'https://checkout.paystack.com' || checkout.username || checkout.password) {
      throw new HttpError(502, 'Paystack returned an unexpected checkout address.');
    }
    url = checkout.href;
  } catch (error) {
    await db.update(paymentAttempts).set({ status: 'failed' }).where(and(
      eq(paymentAttempts.reference, reservation.reference), eq(paymentAttempts.status, 'open'),
      isNull(paymentAttempts.checkoutUrl),
    ));
    throw error;
  }
  const [saved] = await db.update(paymentAttempts).set({ checkoutUrl: url }).where(and(
    eq(paymentAttempts.reference, reservation.reference), eq(paymentAttempts.status, 'open'),
  )).returning({ reference: paymentAttempts.reference });
  if (!saved) throw new HttpError(409, 'This checkout has expired. Please start again.');
  return { url };
}

export async function findAttempt(reference: string) {
  const [attempt] = await getDb().select().from(paymentAttempts).where(eq(paymentAttempts.reference, reference));
  return attempt;
}

export async function verifyPayment(reference: string, invoice: Invoice, deployContext: string) {
  if (invoice.status === 'paid' && invoice.paymentReference === reference) return { status: 'paid' };
  const key = requireKey(deployContext);
  const result = await paystackRequest(key, `/transaction/verify/${encodeURIComponent(reference)}`);
  if (result.reference !== reference || result.amount !== invoice.amount || result.currency !== invoice.currency) {
    throw new HttpError(409, 'The payment details do not match this invoice.');
  }
  const expectedMode = deployContext === 'production' ? 'live' : 'test';
  if (result.domain !== expectedMode) throw new HttpError(409, 'This payment belongs to a different Paystack environment.');
  const db = getDb();
  if (result.status === 'failed') {
    await db.update(paymentAttempts).set({ status: 'failed' }).where(and(
      eq(paymentAttempts.reference, reference), eq(paymentAttempts.status, 'open'),
    ));
    return { status: 'failed' };
  }
  if (result.status !== 'success') return { status: 'pending' };

  await db.transaction(async (transaction) => {
    const [current] = await transaction.select().from(invoices).where(eq(invoices.id, invoice.id)).for('update');
    if (current.status === 'paid') {
      if (current.paymentReference !== reference) {
        console.error('BC_Cloud received an additional successful charge for a paid invoice');
        throw new HttpError(409, 'This invoice has already been paid with another reference.');
      }
      return;
    }
    await transaction.update(invoices).set({ status: 'paid', paidAt: sql`now()`, paymentReference: reference })
      .where(eq(invoices.id, current.id));
    await transaction.update(paymentAttempts).set({ status: 'paid' })
      .where(eq(paymentAttempts.reference, reference));
  });
  return { status: 'paid' };
}
