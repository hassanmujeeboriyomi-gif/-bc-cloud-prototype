import { getStore } from '@netlify/blobs';
import type { Config, Context } from '@netlify/functions';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { getDb } from '../../db';
import { clients, deliveries, invoices, paymentAttempts, projectUpdates, projects } from '../../db/schema';
import { allowedExtensions, maxUploadBytes, services, stages, type Stage } from '../../src/domain';
import { boundedText, checkedId, HttpError, json, objectBody, requireAdmin, requireSameOrigin, requireViewer, respondToError, type Viewer } from '../lib/http';
import { findAttempt, isPaymentReference, paymentKey, startCheckout, verifyPayment } from '../lib/paystack';

export const config: Config = { path: ['/api/workspace', '/api/workspace/*'] };

async function projectFor(projectId: string, viewer: Viewer) {
  const [project] = await getDb().select().from(projects).where(and(
    eq(projects.id, projectId), viewer.admin ? undefined : eq(projects.clientId, viewer.id),
  ));
  if (!project) throw new HttpError(404, 'Project not found.');
  return project;
}

async function invoiceFor(invoiceId: string, viewer: Viewer) {
  const [entry] = await getDb().select({ invoice: invoices }).from(invoices)
    .innerJoin(projects, eq(invoices.projectId, projects.id)).where(and(
      eq(invoices.id, invoiceId), viewer.admin ? undefined : eq(projects.clientId, viewer.id),
    ));
  if (!entry) throw new HttpError(404, 'Invoice not found.');
  return entry.invoice;
}

function fileStore(context: Context) {
  const name = context.deploy.context === 'production' ? 'bc-deliveries' : 'bc-deliveries-preview';
  return getStore({ name, consistency: 'strong' });
}

async function uploadDelivery(request: Request, context: Context, viewer: Viewer, projectId: string) {
  requireAdmin(viewer);
  await projectFor(projectId, viewer);
  if (request.headers.get('content-type') !== 'application/octet-stream') {
    throw new HttpError(415, 'Choose one project file to upload.');
  }
  const encoded = request.headers.get('x-file-name') ?? '';
  let name: string;
  try { name = decodeURIComponent(encoded).normalize('NFC'); } catch { throw new HttpError(400, 'Invalid file name.'); }
  if (!name || name.length > 180 || /[\/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name) || name.startsWith('.')) {
    throw new HttpError(400, 'Use a file name without slashes or hidden characters.');
  }
  const extension = name.includes('.') ? name.split('.').at(-1)?.toLowerCase() : undefined;
  if (!extension || !allowedExtensions.includes(extension)) throw new HttpError(415, 'This file format is not supported.');
  if (Number(request.headers.get('content-length')) > maxUploadBytes) throw new HttpError(413, 'Files must be 4 MB or smaller.');
  const contents = await request.arrayBuffer();
  if (contents.byteLength === 0) throw new HttpError(400, 'The file is empty.');
  if (contents.byteLength > maxUploadBytes) throw new HttpError(413, 'Files must be 4 MB or smaller.');

  const id = randomUUID();
  const store = fileStore(context);
  const db = getDb();
  await store.set(id, contents, { onlyIfNew: true });
  try {
    const [delivery] = await db.insert(deliveries).values({
      id, projectId, uploaderId: viewer.id, fileName: name, size: contents.byteLength,
    }).returning();
    return json({ id: delivery.id }, 201);
  } catch (error) {
    // Keep the file if the database committed but the response was lost.
    await db.select({ id: deliveries.id }).from(deliveries).where(eq(deliveries.id, id))
      .then(async (rows) => { if (!rows.length) await store.delete(id); })
      .catch(() => console.error('BC_Cloud could not confirm cleanup of a delivery upload'));
    throw error;
  }
}

async function downloadDelivery(context: Context, viewer: Viewer, id: string) {
  const [delivery] = await getDb().select({ id: deliveries.id, name: deliveries.fileName }).from(deliveries)
    .innerJoin(projects, eq(deliveries.projectId, projects.id)).where(and(
      eq(deliveries.id, id), viewer.admin ? undefined : and(eq(projects.clientId, viewer.id), isNull(deliveries.withdrawnAt)),
    ));
  if (!delivery) throw new HttpError(404, 'Delivery not found.');
  const contents = await fileStore(context).get(delivery.id, { type: 'arrayBuffer' });
  if (!contents) throw new HttpError(404, 'The delivery file could not be found.');
  const name = encodeURIComponent(delivery.name).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16)}`);
  return new Response(contents, { headers: {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="delivery"; filename*=UTF-8''${name}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  } });
}

async function workspace(viewer: Viewer, context: Context) {
  const db = getDb();
  const visibleProjects = db.select({
    id: projects.id, clientId: projects.clientId, title: projects.title, service: projects.service,
    stage: projects.stage, createdAt: projects.createdAt, updatedAt: projects.updatedAt,
  }).from(projects).where(viewer.admin ? undefined : eq(projects.clientId, viewer.id)).orderBy(desc(projects.updatedAt));
  const directory = viewer.admin ? db.select().from(clients).orderBy(asc(clients.name)) : Promise.resolve([]);
  const [projectList, clientList] = await Promise.all([visibleProjects, directory]);
  return json({ viewer, projects: projectList, clients: clientList, payments: Boolean(paymentKey(context.deploy.context)) });
}

async function createProject(request: Request, viewer: Viewer) {
  const body = await objectBody(request);
  const title = boundedText(body.title, 'Project name', 3, 100);
  const brief = boundedText(body.brief, 'Project brief', 20, 4000);
  const service = services.find((entry) => entry === body.service);
  if (!service) throw new HttpError(400, 'Select a service.');
  let clientId = viewer.id;
  if (viewer.admin) {
    clientId = checkedId(typeof body.clientId === 'string' ? body.clientId : undefined);
    const [client] = await getDb().select({ id: clients.id }).from(clients).where(and(eq(clients.id, clientId), eq(clients.suspended, false)));
    if (!client) throw new HttpError(404, 'Choose an active client.');
  }
  const [project] = await getDb().insert(projects).values({ title, brief, service, clientId }).returning({ id: projects.id });
  return json(project, 201);
}

async function projectDetails(viewer: Viewer, id: string) {
  const project = await projectFor(id, viewer);
  const db = getDb();
  const [updates, files, billing] = await Promise.all([
    db.select({ id: projectUpdates.id, stage: projectUpdates.stage, message: projectUpdates.message, createdAt: projectUpdates.createdAt })
      .from(projectUpdates).where(eq(projectUpdates.projectId, id)).orderBy(desc(projectUpdates.createdAt)),
    db.select({
      id: deliveries.id, fileName: deliveries.fileName, size: deliveries.size,
      createdAt: deliveries.createdAt, withdrawnAt: deliveries.withdrawnAt,
    }).from(deliveries).where(and(
      eq(deliveries.projectId, id), viewer.admin ? undefined : isNull(deliveries.withdrawnAt),
    )).orderBy(desc(deliveries.createdAt)),
    db.select().from(invoices).where(eq(invoices.projectId, id)).orderBy(desc(invoices.createdAt)),
  ]);
  return json({ project, updates, deliveries: files, invoices: billing });
}

async function postUpdate(request: Request, viewer: Viewer, projectId: string) {
  requireAdmin(viewer);
  const body = await objectBody(request);
  const stage = stages.find((value): value is Stage => value === body.stage);
  if (!stage) throw new HttpError(400, 'Choose a valid project status.');
  const message = boundedText(body.message, 'Update', 3, 1800);
  await getDb().transaction(async (transaction) => {
    const [project] = await transaction.update(projects).set({ stage, updatedAt: sql`now()` })
      .where(eq(projects.id, projectId)).returning({ id: projects.id });
    if (!project) throw new HttpError(404, 'Project not found.');
    await transaction.insert(projectUpdates).values({ projectId, stage, message, authorId: viewer.id });
  });
  return json({ updated: true }, 201);
}

async function createInvoice(request: Request, viewer: Viewer, id: string) {
  requireAdmin(viewer);
  await projectFor(id, viewer);
  const body = await objectBody(request);
  const label = boundedText(body.label, 'Invoice description', 3, 140);
  const value = typeof body.amount === 'string' ? body.amount : '';
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(value)) throw new HttpError(400, 'Enter a valid NGN amount with up to two decimal places.');
  const [naira, kobo = ''] = value.split('.');
  const amount = Number(naira) * 100 + Number(kobo.padEnd(2, '0'));
  if (amount < 100 || amount > 2_147_483_647) throw new HttpError(400, 'Enter an amount from ₦1 to ₦21,474,836.47.');
  const [invoice] = await getDb().insert(invoices).values({ projectId: id, label, amount }).returning({ id: invoices.id });
  return json(invoice, 201);
}

async function changeDeliveryVisibility(request: Request, viewer: Viewer, id: string) {
  requireAdmin(viewer);
  const body = await objectBody(request);
  if (typeof body.withdrawn !== 'boolean') throw new HttpError(400, 'Choose the delivery visibility.');
  const [delivery] = await getDb().update(deliveries).set({ withdrawnAt: body.withdrawn ? sql`now()` : null })
    .where(eq(deliveries.id, id)).returning({ id: deliveries.id });
  if (!delivery) throw new HttpError(404, 'Delivery not found.');
  return json(delivery);
}

async function editClient(request: Request, viewer: Viewer, id: string) {
  requireAdmin(viewer);
  if (id === viewer.id) throw new HttpError(400, 'Choose a client account.');
  const body = await objectBody(request);
  const company = boundedText(body.company, 'Company', 0, 120);
  const suspended = body.suspended;
  if (typeof suspended !== 'boolean') throw new HttpError(400, 'Choose the client’s access status.');
  const [client] = await getDb().update(clients).set({ company, suspended }).where(eq(clients.id, id)).returning({ id: clients.id });
  if (!client) throw new HttpError(404, 'Client not found.');
  return json(client);
}

async function verifyForClient(request: Request, viewer: Viewer, context: Context) {
  const body = await objectBody(request);
  let reference = body.reference;
  if (body.invoiceId) {
    const invoice = await invoiceFor(checkedId(typeof body.invoiceId === 'string' ? body.invoiceId : undefined), viewer);
    if (invoice.status === 'paid') return json({ status: 'paid', projectId: invoice.projectId });
    const [open] = await getDb().select({ reference: paymentAttempts.reference }).from(paymentAttempts).where(and(
      eq(paymentAttempts.invoiceId, invoice.id), eq(paymentAttempts.status, 'open'),
    ));
    if (!open) return json({ status: 'pending', projectId: invoice.projectId });
    reference = open.reference;
  }
  if (!isPaymentReference(reference)) throw new HttpError(404, 'Payment not found.');
  const attempt = await findAttempt(reference);
  if (!attempt) throw new HttpError(404, 'Payment not found.');
  const invoice = await invoiceFor(attempt.invoiceId, viewer);
  const result = await verifyPayment(reference, invoice, context.deploy.context);
  return json({ ...result, projectId: invoice.projectId });
}

export default async function handler(request: Request, context: Context) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/workspace\/?/, '').split('/').filter(Boolean);
  const [resource, id, action] = path;
  try {
    if (path.length > 3) throw new HttpError(404, 'This workspace route was not found.');
    if (request.method !== 'GET' && request.method !== 'POST' && request.method !== 'PATCH') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, POST, PATCH', 'Cache-Control': 'private, no-store' } });
    }
    if (request.method !== 'GET') requireSameOrigin(request);
    const viewer = await requireViewer();
    switch (`${request.method} /${resource ?? ''}/${id ? ':id' : ''}/${action ?? ''}`) {
      case 'GET ///': return await workspace(viewer, context);
      case 'POST /projects//': return await createProject(request, viewer);
      case 'GET /projects/:id/': return await projectDetails(viewer, checkedId(id));
      case 'POST /projects/:id/updates': return await postUpdate(request, viewer, checkedId(id));
      case 'POST /projects/:id/deliveries': return await uploadDelivery(request, context, viewer, checkedId(id));
      case 'POST /projects/:id/invoices': return await createInvoice(request, viewer, checkedId(id));
      case 'GET /deliveries/:id/': return await downloadDelivery(context, viewer, checkedId(id));
      case 'PATCH /deliveries/:id/': return await changeDeliveryVisibility(request, viewer, checkedId(id));
      case 'PATCH /clients/:id/': return await editClient(request, viewer, checkedId(id));
      case 'POST /invoices/:id/checkout': {
        if (viewer.admin) throw new HttpError(403, 'Only the project’s client can begin checkout.');
        const invoice = await invoiceFor(checkedId(id), viewer);
        return json(await startCheckout(invoice, viewer.email, url.origin, context.deploy.context));
      }
      case 'POST /payment/:id/':
        if (id === 'verify') return await verifyForClient(request, viewer, context);
        break;
    }
    throw new HttpError(404, 'This workspace route was not found.');
  } catch (error) {
    return respondToError(error, 'workspace request');
  }
}
