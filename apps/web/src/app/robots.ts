import type { MetadataRoute } from 'next';

/** The whole app is private: no crawler may index any path. No sitemap. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: '/' } };
}
