export interface PortfolioImage {
  src: `/portfolio/${string}`;
  alt: string;
  credit?: string;
}

export interface PortfolioProject {
  title: string;
  category: string;
  summary: string;
  designer: string;
  cover: PortfolioImage;
  images: PortfolioImage[];
}

// Only include final, owner-approved projects and images cleared for public use.
export const publishedProjects: PortfolioProject[] = [];
