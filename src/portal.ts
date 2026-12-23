import { acceptInvite, AuthError, getUser, handleAuthCallback, login, logout, requestPasswordRecovery, signup, updateUser } from '@netlify/identity';
import './site.css';
import './portal.css';
import { allowedExtensions, maxUploadBytes, services, stageNames, stages, type Client, type ProjectDetail, type Stage, type Workspace } from './domain';

function select<T extends HTMLElement = HTMLElement>(selector: string, parent: ParentNode = document): T {
  return parent.querySelector<T>(selector)!;
}
function create<T extends keyof HTMLElementTagNameMap>(tag: T, text = '', className = '') {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function template(id: string): HTMLElement {
  return select<HTMLTemplateElement>(`#${id}`).content.firstElementChild!.cloneNode(true) as HTMLElement;
}
function button(label: string, className = 'button button-outline') {
  const node = create('button', label, className);
  node.type = 'button';
  return node;
}
function notice(node: HTMLElement, text = '', tone = '') {
  node.textContent = text;
  node.hidden = !text;
  node.dataset.tone = tone;
}
const auth = select('#auth');
const authForm = select<HTMLFormElement>('#auth-form');
const authNote = select('#auth-note');
const bootNote = select('#boot-note');
const workspace = select('#workspace');
const workspaceNote = select('#workspace-note');
const content = select('#workspace-content');
const signOut = select<HTMLButtonElement>('#sign-out');
const requestProject = select<HTMLButtonElement>('#request-project');
const params = new URLSearchParams(window.location.search);
const wantsProject = params.get('request') === '1';

type AuthMode = 'login' | 'signup' | 'recovery' | 'reset' | 'invite';
const authModes: Record<AuthMode, { title: string; description: string; action: string }> = {
  login: { title: 'Sign in', description: 'Use the email address for your BC_Cloud account.', action: 'Sign in' },
  signup: { title: 'Create your account', description: 'Register to request projects and follow the work.', action: 'Create account' },
  recovery: { title: 'Reset your password', description: 'Enter your account email to request a reset link.', action: 'Send reset link' },
  reset: { title: 'Set a new password', description: 'Choose a password with at least 8 characters.', action: 'Update password' },
  invite: { title: 'Accept your invitation', description: 'Choose a password with at least 8 characters.', action: 'Accept invitation' },
};
let mode: AuthMode = wantsProject ? 'signup' : 'login';
let inviteToken: string | undefined;
let state: Workspace;
let renderVersion = 0;

function setAuthMode(next: AuthMode) {
  mode = next;
  const copy = authModes[mode];
  select('#auth-title').textContent = copy.title;
  select('#auth-description').textContent = copy.description;
  select('#auth-submit').textContent = copy.action;
  const visible = {
    name: mode === 'signup',
    email: mode !== 'reset' && mode !== 'invite',
    password: mode !== 'recovery',
  };
  for (const [name, show] of Object.entries(visible)) {
    const label = select(`#auth-${name}-label`);
    const input = select<HTMLInputElement>('input', label);
    label.hidden = !show;
    input.disabled = !show;
    input.required = show;
    if (name === 'password') {
      input.value = '';
      input.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
      input.minLength = mode === 'login' ? 1 : 8;
    }
  }
  for (const control of auth.querySelectorAll<HTMLButtonElement>('[data-auth-mode]')) {
    const target = control.dataset.authMode;
    control.hidden = mode === target || ((mode === 'reset' || mode === 'invite') && target !== 'recovery');
  }
  notice(authNote);
  bootNote.hidden = true;
  auth.hidden = false;
  workspace.hidden = true;
}

function authMessage(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof AuthError) {
    if (error.status === 401 || error.status === 400 && mode === 'login') return 'Check your email and password, and confirm your email before signing in.';
    if (error.status === 403 && mode === 'signup') return 'Registration is unavailable at the moment.';
    if (error.status === 422) return 'Check your email address and use a password with at least 8 characters.';
    if (error.status === 429) return 'Too many requests. Wait a few minutes and try again.';
  }
  return 'BC_Cloud could not complete this account request. Please try again.';
}

class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function checkedResponse(path: string, options?: RequestInit) {
  const response = await fetch(`/api/workspace${path}`, options);
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new ApiError(response.status, typeof result?.error === 'string' ? result.error : 'The workspace request could not be completed.');
  }
  return response;
}
async function api<T>(path = '', options?: RequestInit): Promise<T> {
  return (await checkedResponse(path, options)).json();
}
function send<T>(path: string, data: object, method = 'POST') {
  return api<T>(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
}
function message(error: unknown) {
  return error instanceof ApiError ? error.message : 'The request could not be completed. Please try again.';
}

for (const control of auth.querySelectorAll<HTMLButtonElement>('[data-auth-mode]')) {
  control.addEventListener('click', () => setAuthMode(control.dataset.authMode as AuthMode));
}
authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = select<HTMLButtonElement>('#auth-submit');
  const form = new FormData(authForm);
  const email = String(form.get('email') ?? '').trim();
  const password = String(form.get('password') ?? '');
  const currentMode = mode;
  submit.disabled = true;
  notice(authNote);
  try {
    if (currentMode === 'signup') {
      const name = String(form.get('name') ?? '').trim();
      if (name.length < 2) throw new ApiError(400, 'Enter your full name.');
      const user = await signup(email, password, { full_name: name });
      if (user.confirmedAt && await getUser()) await openWorkspace();
      else {
        setAuthMode('login');
        notice(authNote, 'Check your email for a confirmation link before signing in.', 'success');
      }
    } else if (currentMode === 'recovery') {
      try { await requestPasswordRecovery(email); } catch (error) {
        if (!(error instanceof AuthError) || error.status !== 404) throw error;
      }
      setAuthMode('login');
      notice(authNote, 'If an account uses that address, a password reset link is on its way.', 'success');
    } else if (currentMode === 'reset') {
      await updateUser({ password });
      await openWorkspace();
      notice(workspaceNote, 'Password updated.', 'success');
    } else if (currentMode === 'invite' && inviteToken) {
      await acceptInvite(inviteToken, password);
      inviteToken = undefined;
      await openWorkspace();
    } else {
      await login(email, password);
      await openWorkspace();
    }
  } catch (error) {
    notice(authNote, authMessage(error), 'error');
  } finally {
    select<HTMLInputElement>('#auth-password-label input').value = '';
    submit.disabled = false;
  }
});
signOut.addEventListener('click', async () => {
  signOut.disabled = true;
  try {
    await logout();
    window.location.replace('/portal/');
  } catch {
    notice(workspaceNote, 'Sign-out could not finish. Try again.', 'error');
    signOut.disabled = false;
  }
});

const stageBadge = (stage: Stage) => {
  const badge = create('span', stageNames[stage], 'stage');
  badge.dataset.stage = stage;
  return badge;
};
const showDate = (value: string) => new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium' }).format(new Date(value));
const naira = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' });

function showView(active: 'projects' | 'clients') {
  for (const tab of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
    if (tab.dataset.view === active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
}
function setProjectUrl(id?: string) {
  const url = new URL(window.location.href);
  url.searchParams.delete('request');
  if (id) url.searchParams.set('project', id);
  else url.searchParams.delete('project');
  window.history.replaceState(null, '', url);
}
function panel(title: string, copy?: string) {
  const node = create('section', '', 'panel');
  node.append(create('h2', title));
  if (copy) node.append(create('p', copy));
  return node;
}
function renderProjects() {
  renderVersion++;
  showView('projects');
  setProjectUrl();
  content.replaceChildren();
  if (!state.projects.length) {
    const empty = panel('No projects yet', state.viewer.admin ? 'Projects appear here as clients submit briefs or you create a project for them.' : 'Start with a brief. Your requests, progress updates and final files appear here.');
    empty.classList.add('empty-panel');
    content.append(empty);
    return;
  }
  const grid = create('div', '', 'project-grid');
  for (const project of state.projects) {
    const card = button('', 'panel project-card');
    const client = state.clients.find((entry) => entry.id === project.clientId);
    card.append(stageBadge(project.stage), create('h2', project.title), create('span', client ? `${client.name} · ${project.service}` : project.service, 'card-meta'),
      create('span', `Updated ${showDate(project.updatedAt)}`, 'card-meta'));
    card.addEventListener('click', () => void openProject(project.id));
    grid.append(card);
  }
  content.append(grid);
}

function bindForm(form: HTMLFormElement, submitForm: (values: FormData) => Promise<void>) {
  const submit = select<HTMLButtonElement>('button[type=submit]', form);
  const feedback = select('[data-form-feedback]', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    notice(feedback);
    try { await submitForm(new FormData(form)); }
    catch (error) { notice(feedback, message(error), 'error'); }
    finally { submit.disabled = false; }
  });
}

function renderRequest() {
  renderVersion++;
  showView('projects');
  setProjectUrl();
  const back = button('← All projects', 'link-button');
  back.addEventListener('click', renderProjects);
  if (state.viewer.admin && !state.clients.some((client) => !client.suspended && client.id !== state.viewer.id)) {
    content.replaceChildren(back, panel('No active clients', 'Clients appear here after confirming their email and opening BC_Cloud.'));
    return;
  }
  const editor = template('project-template');
  const form = select<HTMLFormElement>('form', editor);
  const service = select<HTMLSelectElement>('[name=service]', editor);
  service.add(new Option('Choose a service', ''));
  for (const entry of services) service.add(new Option(entry, entry));
  if (state.viewer.admin) {
    select('[data-client-label]', editor).hidden = false;
    const clients = select<HTMLSelectElement>('[name=clientId]', editor);
    clients.disabled = false;
    clients.required = true;
    clients.add(new Option('Choose a client', ''));
    for (const entry of state.clients.filter((client) => !client.suspended && client.id !== state.viewer.id)) {
      clients.add(new Option(`${entry.name} (${entry.email})`, entry.id));
    }
  }
  bindForm(form, async (values) => {
    const project = await send<{ id: string }>('/projects', Object.fromEntries(values));
    await refresh();
    await openProject(project.id);
    notice(workspaceNote, state.viewer.admin ? 'Project created.' : 'Your brief was submitted.', 'success');
  });
  content.replaceChildren(back, editor);
}

function renderClients() {
  renderVersion++;
  showView('clients');
  setProjectUrl();
  const directory = state.clients.filter((client) => client.id !== state.viewer.id);
  if (!directory.length) {
    content.replaceChildren(panel('No clients yet', 'Confirmed clients appear after they first open their workspace.'));
    return;
  }
  const grid = create('div', '', 'project-grid');
  for (const client of directory) {
    const card = button('', 'panel project-card');
    card.append(create('h2', client.name), create('span', client.email, 'card-meta'),
      create('span', client.suspended ? 'Paused' : client.company || 'Active', 'stage'));
    card.addEventListener('click', () => editClient(client));
    grid.append(card);
  }
  content.replaceChildren(grid);
}

function editClient(client: Client) {
  const back = button('← All clients', 'link-button');
  back.addEventListener('click', renderClients);
  const editor = template('client-template');
  select('[data-client-name]', editor).textContent = client.name;
  select('[data-client-email]', editor).textContent = client.email;
  select<HTMLInputElement>('[name=company]', editor).value = client.company;
  select<HTMLSelectElement>('[name=access]', editor).value = client.suspended ? 'paused' : 'active';
  bindForm(select('form', editor), async (values) => {
    await send(`/clients/${client.id}`, { company: values.get('company'), suspended: values.get('access') === 'paused' }, 'PATCH');
    await refresh();
    renderClients();
    notice(workspaceNote, 'Client account updated.', 'success');
  });
  content.replaceChildren(back, editor);
}

function listPanel(title: string, empty: string, entries: HTMLLIElement[]) {
  const frame = panel(title, entries.length ? undefined : empty);
  if (entries.length) {
    const list = create('ul', '', 'item-list');
    list.append(...entries);
    frame.append(list);
  }
  return frame;
}

function projectTools(detail: ProjectDetail) {
  const tools = template('admin-tools-template');
  const id = detail.project.id;
  const stage = select<HTMLSelectElement>('[name=stage]', tools);
  for (const entry of stages) stage.add(new Option(stageNames[entry], entry));
  stage.value = detail.project.stage;
  const file = select<HTMLInputElement>('[name=delivery]', tools);
  file.accept = allowedExtensions.map((extension) => `.${extension}`).join(',');
  bindForm(select('[data-form=update]', tools), async (values) => {
    await send(`/projects/${id}/updates`, Object.fromEntries(values));
    await refresh();
    await openProject(id);
    notice(workspaceNote, 'Progress update posted.', 'success');
  });
  bindForm(select('[data-form=delivery]', tools), async (values) => {
    const selected = values.get('delivery');
    if (!(selected instanceof File) || !selected.size) throw new ApiError(400, 'Choose a file to deliver.');
    if (selected.size > maxUploadBytes) throw new ApiError(413, 'Choose a file 4 MB or smaller.');
    await api(`/projects/${id}/deliveries`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(selected.name) }, body: selected,
    });
    await openProject(id);
    notice(workspaceNote, 'Delivery ready for the client.', 'success');
  });
  bindForm(select('[data-form=invoice]', tools), async (values) => {
    await send(`/projects/${id}/invoices`, { label: values.get('label'), amount: values.get('amount') });
    await openProject(id);
    notice(workspaceNote, 'Invoice issued.', 'success');
  });
  return tools;
}

function runAction(node: HTMLButtonElement, action: () => Promise<void>) {
  node.addEventListener('click', async () => {
    node.disabled = true;
    notice(workspaceNote);
    try { await action(); }
    catch (error) { notice(workspaceNote, message(error), 'error'); }
    finally { node.disabled = false; }
  });
}

function renderDetail(detail: ProjectDetail) {
  const { project } = detail;
  const shell = create('div', '', 'project-detail');
  const left = create('div');
  const right = create('div');
  const brief = panel(project.title);
  brief.append(stageBadge(project.stage), create('p', project.service, 'card-meta'), create('p', project.brief, 'project-brief'));
  const timeline = detail.updates.map((update) => {
    const entry = create('li');
    entry.append(stageBadge(update.stage), create('p', update.message, 'timeline-message'), create('p', showDate(update.createdAt), 'card-meta'));
    return entry;
  });
  const opened = create('li');
  opened.append(stageBadge('requested'), create('p', 'Project brief submitted.'), create('p', showDate(project.createdAt), 'card-meta'));
  left.append(brief, listPanel('Progress', '', [...timeline, opened]));
  const files = detail.deliveries.map((file) => {
    const row = create('li');
    const download = button('Download');
    runAction(download, async () => {
      const response = await checkedResponse(`/deliveries/${file.id}`);
      const localUrl = URL.createObjectURL(await response.blob());
      const link = create('a');
      link.href = localUrl;
      link.download = file.fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(localUrl), 30_000);
    });
    const size = file.size >= 1024 ? `${Math.round(file.size / 1024)} KB` : `${file.size} B`;
    const rowActions = create('div', '', 'row-actions');
    rowActions.append(download);
    const withdrawn = Boolean(file.withdrawnAt);
    if (state.viewer.admin) {
      const toggle = button(withdrawn ? 'Restore delivery' : 'Withdraw delivery');
      runAction(toggle, async () => {
        await send(`/deliveries/${file.id}`, { withdrawn: !withdrawn }, 'PATCH');
        await openProject(project.id);
        notice(workspaceNote, withdrawn ? 'Delivery restored for the client.' : 'Delivery withdrawn from the client workspace.', 'success');
      });
      rowActions.append(toggle);
    }
    row.append(create('strong', file.fileName), create('p', `${size} · ${showDate(file.createdAt)}`, 'card-meta'));
    if (withdrawn) row.append(create('span', 'Withdrawn', 'stage'));
    row.append(rowActions);
    return row;
  });
  const bills = detail.invoices.map((invoice) => {
    const row = create('li');
    const paid = invoice.status === 'paid';
    const status = create('span', paid ? 'Paid' : 'Unpaid', 'stage');
    status.dataset.stage = invoice.status;
    row.append(status, create('strong', invoice.label), create('p', naira.format(invoice.amount / 100)));
    if (paid && invoice.paidAt) row.append(create('p', `Paid ${showDate(invoice.paidAt)}`, 'card-meta'));
    if (!paid && !state.viewer.admin) {
      if (state.payments) {
        const actions = create('div', '', 'row-actions');
        const checkout = button('Pay with Paystack', 'button button-dark');
        const check = button('Check payment');
        runAction(checkout, async () => {
          const result = await send<{ url: string }>(`/invoices/${invoice.id}/checkout`, {});
          const url = new URL(result.url);
          if (url.origin !== 'https://checkout.paystack.com') throw new ApiError(502, 'Unexpected checkout address.');
          window.location.assign(url.href);
        });
        runAction(check, async () => { await checkPayment({ invoiceId: invoice.id }); });
        actions.append(checkout, check);
        row.append(actions);
      } else row.append(create('p', 'Online checkout is unavailable in this environment.', 'card-meta'));
    }
    return row;
  });
  right.append(listPanel('Deliveries', 'Final files appear here when the studio delivers them.', files), listPanel('Invoices', 'No invoices have been issued.', bills));
  shell.append(left, right);
  const back = button('← All projects', 'link-button');
  back.addEventListener('click', renderProjects);
  content.replaceChildren(back, shell);
  if (state.viewer.admin) content.append(projectTools(detail));
}

async function openProject(id: string) {
  const version = ++renderVersion;
  const prior = content.firstElementChild;
  const loading = create('p', 'Loading project…');
  loading.role = 'status';
  if (prior) content.prepend(loading);
  else content.replaceChildren(loading);
  try {
    const result = await api<ProjectDetail>(`/projects/${encodeURIComponent(id)}`);
    if (version !== renderVersion) return;
    showView('projects');
    setProjectUrl(id);
    renderDetail(result);
  } catch (error) {
    if (version !== renderVersion) return;
    if (!prior) renderProjects();
    notice(workspaceNote, message(error), 'error');
  } finally {
    loading.remove();
  }
}

async function checkPayment(payload: { invoiceId: string } | { reference: string }) {
  const result = await send<{ status: 'paid' | 'pending' | 'failed'; projectId: string }>('/payment/verify', payload);
  const texts = {
    paid: 'Paystack has confirmed this payment.',
    pending: 'Paystack has not confirmed payment. If you just paid, check again shortly.',
    failed: 'Paystack reported a failed payment. You can start checkout again.',
  };
  await openProject(result.projectId);
  notice(workspaceNote, texts[result.status], result.status === 'paid' ? 'success' : '');
}

async function refresh() { state = await api<Workspace>(); }

async function openWorkspace() {
  await refresh();
  auth.hidden = true;
  bootNote.hidden = true;
  workspace.hidden = false;
  signOut.hidden = false;
  const admin = state.viewer.admin;
  select('#workspace-role').textContent = admin ? 'Administrator workspace' : 'Client workspace';
  select('#workspace-title').replaceChildren(document.createTextNode(admin ? 'Studio dashboard' : 'My projects'), create('span', '.', 'brand-period'));
  select('#workspace-name').textContent = state.viewer.name;
  select('#workspace-nav').hidden = !admin;
  requestProject.replaceChildren(document.createTextNode(admin ? 'New project ' : 'Request a project '), create('span', '↗'));
  requestProject.lastElementChild?.setAttribute('aria-hidden', 'true');
  const reference = params.get('reference') ?? params.get('trxref');
  const initialProject = params.get('project');
  if (reference) {
    renderProjects();
    try {
      await checkPayment({ reference });
      params.delete('reference');
      params.delete('trxref');
      const clean = new URL(window.location.href);
      clean.searchParams.delete('reference');
      clean.searchParams.delete('trxref');
      window.history.replaceState(null, '', clean);
    } catch (error) { notice(workspaceNote, message(error), 'error'); }
  } else if (initialProject) await openProject(initialProject);
  else if (wantsProject && !admin) renderRequest();
  else renderProjects();
}

requestProject.addEventListener('click', renderRequest);
select('[data-view=projects]').addEventListener('click', renderProjects);
select('[data-view=clients]').addEventListener('click', renderClients);

async function boot() {
  try {
    const callback = await handleAuthCallback();
    if (callback?.type === 'recovery') return setAuthMode('reset');
    if (callback?.type === 'invite') {
      inviteToken = callback.token;
      return setAuthMode('invite');
    }
    if (await getUser()) await openWorkspace();
    else setAuthMode(mode);
  } catch (error) {
    setAuthMode('login');
    notice(authNote, authMessage(error), 'error');
    if (await getUser()) signOut.hidden = false;
  }
}
void boot();
