export const services = ['Brand identity', 'Editorial design', 'Digital design', 'Other'] as const;
export const stages = ['requested', 'planned', 'in_progress', 'in_review', 'delivered', 'closed'] as const;
export type Stage = typeof stages[number];
export const stageNames: Record<Stage, string> = {
  requested: 'Requested',
  planned: 'Planned',
  in_progress: 'In progress',
  in_review: 'In review',
  delivered: 'Delivered',
  closed: 'Closed',
};
export const maxUploadBytes = 4 * 1024 * 1024;
export const allowedExtensions = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'zip', 'ai', 'psd', 'eps', 'svg', 'indd', 'fig', 'mp4'];

export interface Client {
  id: string;
  name: string;
  email: string;
  company: string;
  suspended: boolean;
}

export interface Project {
  id: string;
  clientId: string;
  title: string;
  service: string;
  brief: string;
  stage: Stage;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectUpdate {
  id: string;
  stage: Stage;
  message: string;
  createdAt: string;
}

export interface Delivery {
  id: string;
  fileName: string;
  size: number;
  createdAt: string;
  withdrawnAt: string | null;
}

export interface Invoice {
  id: string;
  label: string;
  amount: number;
  status: 'unpaid' | 'paid';
  createdAt: string;
  paidAt: string | null;
  paymentReference: string | null;
}

export interface Workspace {
  viewer: Client & { admin: boolean };
  projects: Omit<Project, 'brief'>[];
  clients: Client[];
  payments: boolean;
}

export interface ProjectDetail {
  project: Project;
  updates: ProjectUpdate[];
  deliveries: Delivery[];
  invoices: Invoice[];
}
