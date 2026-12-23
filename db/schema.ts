import { sql } from 'drizzle-orm';
import { check, index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid, boolean } from 'drizzle-orm/pg-core';
import { stages } from '../src/domain';

const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
export const projectStage = pgEnum('project_stage', stages);
export const invoiceStatus = pgEnum('invoice_status', ['unpaid', 'paid']);
export const attemptStatus = pgEnum('attempt_status', ['open', 'failed', 'paid']);

export const clients = pgTable('clients', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  company: text('company').notNull().default(''),
  suspended: boolean('suspended').notNull().default(false),
});

export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  clientId: uuid('client_id').notNull().references(() => clients.id),
  title: text('title').notNull(),
  service: text('service').notNull(),
  brief: text('brief').notNull(),
  stage: projectStage('stage').notNull().default('requested'),
  createdAt: time('created_at').notNull().defaultNow(),
  updatedAt: time('updated_at').notNull().defaultNow(),
}, (table) => [index('projects_client_idx').on(table.clientId, table.updatedAt)]);

export const projectUpdates = pgTable('project_updates', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  authorId: uuid('author_id').notNull().references(() => clients.id),
  stage: projectStage('stage').notNull(),
  message: text('message').notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
}, (table) => [index('updates_project_idx').on(table.projectId, table.createdAt)]);

export const deliveries = pgTable('deliveries', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  uploaderId: uuid('uploader_id').notNull().references(() => clients.id),
  fileName: text('file_name').notNull(),
  size: integer('size').notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
  withdrawnAt: time('withdrawn_at'),
}, (table) => [index('deliveries_project_idx').on(table.projectId), check('delivery_size_positive', sql`${table.size} > 0`)]);

export const invoices = pgTable('invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  label: text('label').notNull(),
  amount: integer('amount').notNull(),
  currency: text('currency').notNull().default('NGN'),
  status: invoiceStatus('status').notNull().default('unpaid'),
  createdAt: time('created_at').notNull().defaultNow(),
  paidAt: time('paid_at'),
  paymentReference: text('payment_reference').unique(),
}, (table) => [
  index('invoices_project_idx').on(table.projectId),
  check('invoice_amount_positive', sql`${table.amount} > 0`),
  check('invoice_currency_ngn', sql`${table.currency} = 'NGN'`),
  check('invoice_settlement_fields', sql`(${table.status} = 'paid') = (${table.paidAt} is not null and ${table.paymentReference} is not null)`),
]);

export const paymentAttempts = pgTable('payment_attempts', {
  reference: text('reference').primaryKey(),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  status: attemptStatus('status').notNull().default('open'),
  checkoutUrl: text('checkout_url'),
  createdAt: time('created_at').notNull().defaultNow(),
}, (table) => [
  index('payment_attempts_invoice_idx').on(table.invoiceId),
  uniqueIndex('payment_attempts_open_invoice_idx').on(table.invoiceId).where(sql`${table.status} = 'open'`),
]);
