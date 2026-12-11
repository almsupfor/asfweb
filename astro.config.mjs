import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://almtunasupporter.se',
  // Keep the whitespace between inline elements as written; Astro 7's default ('jsx') drops some of it.
  compressHTML: true,
  redirects: {
    '/bortaguiden': '/matcher',
  },
});
