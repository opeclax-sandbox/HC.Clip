# HC.Clip

**HC.Clip** is a Netflix-inspired video discovery and playback web MVP built with React and Vite.\n\nLive site: https://opeclax-sandbox.github.io/HC.Clip/

## Run locally

```bash
npm install
npm run dev
```

Create a production build:

```bash
npm run build
npm run preview
```

## Backend foundation (Supabase)

- Email/password sign-up and sign-in UI (requires Supabase environment variables)
- Role-aware Admin shortcut and Video Studio for creating, editing, publishing, archiving and deleting catalog entries
- Private video/poster uploads and signed playback URLs
- Published Supabase catalog is loaded by the home page when configured
- PostgreSQL schema for profiles, videos, favorites and watch progress
- Row Level Security policies for public published catalog and admin-only video management
- Private Storage bucket and signed playback URL helper
- Setup guide: [docs/backend-setup.md](docs/backend-setup.md)

Configure `.env.local` from `.env.example` and apply the SQL migration before enabling real accounts or media.

## MVP features

- Responsive dark streaming-style home page
- Featured title hero and genre filters
- Search by title
- Favorites list (session state)
- Demo video player modal
- Mobile navigation

## Project structure

- `src/App.jsx` — app shell, navigation, catalog interactions, player
- `src/data/catalog.js` — demo catalog data
- `src/styles.css` — responsive design system
- `docs/architecture.md` — architecture and production roadmap
- `docs/metadata-collection.md` — separate public metadata research notes

## Important

All displayed titles and the sample playback clip are demo content. Production playback must use video sources the operator owns or is authorized to distribute. The metadata research dataset is separate from the app catalog and is not used to surface or play explicit media.

## License

See [LICENSE](LICENSE).
