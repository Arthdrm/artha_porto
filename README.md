# Artha's Portfolio

Personal portfolio and technical case-study blog for **Kadek Artha Darma Pradnyana** — Data Specialist focused on Google BigQuery data warehousing, Dataform orchestration, Python ETL pipelines, and machine learning.

## Tech Stack

- **Framework:** [Astro](https://astro.build/)
- **Styling:** [Tailwind CSS](https://tailwindcss.com/)
- **Content:** Astro Content Collections (Markdown / MDX) with `remark-math` & `rehype-katex`
- **Custom Plugins:** `rehype-notion-captions` for converting Notion-exported image/caption pairs into `<figure>` / `<figcaption>` elements
- **Code Highlighting:** Shiki (`github-light` / `github-dark`)

## Features

- Split-screen home page with interactive experience cards and project showcase
- Centered, blog-style case study pages with:
  - `Space Grotesk` display headings and `Geist` body typography
  - Top Table of Contents and vertically centered dynamic scroll-spy side navigation
  - Notion-style callouts, KaTeX math rendering, and auto-playing demo video support
- Static build optimized for Netlify deployment

## Local Development

```bash
pnpm install
pnpm dev
```

### Build & Typecheck

```bash
pnpm run check
pnpm run build
```

## License & Attribution

- Built on top of the [Polaris](https://github.com/educlopez/Polaris) portfolio template (see `LICENSE.md` for the template's code license).
- All original articles, case studies, images, and videos (`src/content/` and `public/`) are **© 2026 Kadek Artha Darma Pradnyana. All rights reserved.**
