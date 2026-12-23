CREATE TYPE "attempt_status" AS ENUM('open', 'failed', 'paid');--> statement-breakpoint
CREATE TYPE "invoice_status" AS ENUM('unpaid', 'paid');--> statement-breakpoint
CREATE TYPE "project_stage" AS ENUM('requested', 'planned', 'in_progress', 'in_review', 'delivered', 'closed');--> statement-breakpoint
CREATE TABLE "clients" (
	"id" uuid PRIMARY KEY,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"company" text DEFAULT '' NOT NULL,
	"suspended" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"project_id" uuid NOT NULL,
	"uploader_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "delivery_size_positive" CHECK ("size" > 0)
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"project_id" uuid NOT NULL,
	"label" text NOT NULL,
	"amount" integer NOT NULL,
	"currency" text DEFAULT 'NGN' NOT NULL,
	"status" "invoice_status" DEFAULT 'unpaid'::"invoice_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone,
	"payment_reference" text UNIQUE,
	CONSTRAINT "invoice_amount_positive" CHECK ("amount" > 0),
	CONSTRAINT "invoice_currency_ngn" CHECK ("currency" = 'NGN'),
	CONSTRAINT "invoice_settlement_fields" CHECK (("status" = 'paid') = ("paid_at" is not null and "payment_reference" is not null))
);
--> statement-breakpoint
CREATE TABLE "payment_attempts" (
	"reference" text PRIMARY KEY,
	"invoice_id" uuid NOT NULL,
	"status" "attempt_status" DEFAULT 'open'::"attempt_status" NOT NULL,
	"checkout_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"project_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"stage" "project_stage" NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"client_id" uuid NOT NULL,
	"title" text NOT NULL,
	"service" text NOT NULL,
	"brief" text NOT NULL,
	"stage" "project_stage" DEFAULT 'requested'::"project_stage" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "deliveries_project_idx" ON "deliveries" ("project_id");--> statement-breakpoint
CREATE INDEX "invoices_project_idx" ON "invoices" ("project_id");--> statement-breakpoint
CREATE INDEX "payment_attempts_invoice_idx" ON "payment_attempts" ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_attempts_open_invoice_idx" ON "payment_attempts" ("invoice_id") WHERE "status" = 'open';--> statement-breakpoint
CREATE INDEX "updates_project_idx" ON "project_updates" ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "projects_client_idx" ON "projects" ("client_id","updated_at");--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id");--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_uploader_id_clients_id_fkey" FOREIGN KEY ("uploader_id") REFERENCES "clients"("id");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id");--> statement-breakpoint
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_invoice_id_invoices_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id");--> statement-breakpoint
ALTER TABLE "project_updates" ADD CONSTRAINT "project_updates_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id");--> statement-breakpoint
ALTER TABLE "project_updates" ADD CONSTRAINT "project_updates_author_id_clients_id_fkey" FOREIGN KEY ("author_id") REFERENCES "clients"("id");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_client_id_clients_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id");