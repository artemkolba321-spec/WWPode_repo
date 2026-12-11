# WWPode Registry

The public package registry for the WWScript ecosystem.

## Technology

- Frontend: React + JavaScript + Vite
- Backend: Node.js + Express
- Package format: `.wwp` file containing a ZIP archive
- Package manifest: `project.toml`, matching the WWPode project format
- License: GNU General Public License v2.0 (GPL-2.0-only)

## Package identity and manifest

A registry package is identified by its **project ID**, not by its display name. The ID uses the same reverse-DNS format already validated by WWPode in WWScript, for example `org.example.my-package`.

The `.wwp` file is a regular ZIP archive renamed with the `.wwp` extension. It must contain `project.toml` and the entry file declared by `[project].entry` at the archive root.

Example `project.toml`:

```toml
[project]
id = "org.example.my-package"
name = "my-package"
version = "1.0.0"
entry = "main.wws"

[dependencies]
```

- `project.id`: required unique package identifier; used for registry lookup, version identity, and downloads.
- `project.name`: human-readable package name; used for display and search, never as the installation identifier.
- `project.version`: required semantic version.
- `project.entry`: optional relative `.wws` entry path; defaults to `main.wws`.

The registry allows multiple versions of the same package ID, but rejects publishing the same ID and version twice. The package directory displays the latest version for each ID.

## Publishing

1. Create a WWPode package with `wwp init` and set its `[project].id` in `project.toml`.
2. Include `project.toml` and the declared entry file in the ZIP archive.
3. Rename the ZIP archive to a `.wwp` file.
4. Open the Registry website and use **Publish your package**.
5. The registry validates the archive, manifest, package ID, version, and entry file. A valid package becomes public immediately.

The upload limit is 50 MB. The archive validator also limits entry count and expanded size, and rejects unsafe paths and symbolic links.

## API

- `GET /api/packages?q=<query>` — search by package ID, display name, or description.
- `POST /api/packages` — publish a `.wwp` archive (multipart field: `package`).
- `GET /api/packages/:id/download` — download the latest version using the exact package ID.
- `GET /api/health` — health check.

The download route uses the package ID, not its display name.

## Development

Install dependencies separately:

```sh
cd server
npm install
npm run dev
```

In another terminal:

```sh
cd client
npm install
npm run dev
```

The frontend uses `http://localhost:3000` for the API by default. Set `VITE_API_URL` to override it.

### Supabase Storage (production)

The registry can store package archives and its package index in Supabase Storage. Create a **private** Storage bucket named `pkg` (or set a different bucket name), then configure these environment variables on the Render server:

- `SUPABASE_URL` — the Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY` — the server-side service-role key. Keep it secret; never expose it to the frontend or commit it to Git.
- `SUPABASE_STORAGE_BUCKET` — optional; defaults to `pkg`.

The server stores package archives under `packages/<package-id>/<version>.wwp` and the registry index at `_registry/packages.json`. Downloads are proxied through the registry API, so the bucket can remain private. When Supabase credentials are absent, local filesystem storage remains available for development. On first startup with Supabase configured and no remote index yet, the server attempts to migrate packages from the previous local `server/data` directory.

## Current MVP notes

- Package browsing, search, upload, validation, version-aware package IDs, and downloads are implemented.
- Publishing is currently unauthenticated. Add author authentication and abuse protection before exposing the upload endpoint to the public internet.
- Package archives and the registry index use Supabase Storage when the server credentials are configured; local filesystem storage remains the development fallback.
- The WWPode CLI supports local directory, Git, and direct registry installation by exact package ID.
- Configure the Supabase environment variables on Render before expecting production uploads and downloads to use the `pkg` bucket.
