import './site.css';
import { publishedProjects, type PortfolioImage } from './portfolio';

const authHash = new URLSearchParams(window.location.hash.slice(1));
if (['confirmation_token', 'recovery_token', 'invite_token', 'email_change_token', 'access_token', 'error_code', 'error']
  .some((key) => authHash.has(key))) {
  window.location.replace(`/portal/${window.location.hash}`);
}

const menu = document.querySelector<HTMLButtonElement>('.menu-toggle')!;
const navigation = document.querySelector<HTMLElement>('.site-nav')!;
function setMenu(open: boolean) {
  menu.setAttribute('aria-expanded', String(open));
  navigation.classList.toggle('is-open', open);
}
menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
navigation.addEventListener('click', (event) => {
  if (event.target instanceof HTMLAnchorElement) setMenu(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    menu.focus();
  }
});
document.querySelector('[data-year]')!.textContent = String(new Date().getFullYear());

function makeFigure(image: PortfolioImage) {
  const figure = document.createElement('figure');
  const img = document.createElement('img');
  img.src = image.src;
  img.alt = image.alt;
  img.loading = 'lazy';
  figure.append(img);
  if (image.credit) {
    const credit = document.createElement('figcaption');
    credit.textContent = image.credit;
    figure.append(credit);
  }
  return figure;
}

if (publishedProjects.length) {
  const grid = document.querySelector<HTMLElement>('#portfolio-grid')!;
  for (const project of publishedProjects) {
    const card = document.createElement('article');
    card.className = 'portfolio-project';
    const title = document.createElement('h3');
    title.textContent = project.title;
    const category = document.createElement('p');
    category.className = 'eyebrow';
    category.textContent = project.category;
    const description = document.createElement('p');
    description.textContent = project.summary;
    const designer = document.createElement('p');
    designer.className = 'portfolio-designer';
    designer.textContent = `Design by ${project.designer}`;
    card.append(makeFigure(project.cover), category, title, description, designer);
    if (project.images.length) {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'View project images';
      details.append(summary, ...project.images.map(makeFigure));
      card.append(details);
    }
    grid.append(card);
  }
  document.querySelector<HTMLElement>('#work-empty')!.hidden = true;
  grid.hidden = false;
}
