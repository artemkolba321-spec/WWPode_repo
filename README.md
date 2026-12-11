# WWPode Registry

The official package registry for the WWScript ecosystem.

## Technology

- Frontend: React + JavaScript + Vite
- Backend: Node.js + Express
- Package format: `.wwp` file containing a ZIP archive
- Required archive manifest: `package.toml`
- License: GNU General Public License v2.0 (GPL-2.0-only)

## Package manifest

A `.wwp` file is a regular ZIP archive renamed with the `.wwp` extension. The archive must contain `package.toml` in its root.

The registry currently accepts either root-level fields:

```toml
name = "my-package"
version = "1.0.0"
description = "A package for WWScript"
```

or the same fields inside a `[package]` table:

```toml
[package]
name = "my-package"
version = "1.0.0"
description = "A package for WWScript"
```

Package names may contain letters, numbers, dots, underscores, and hyphens. Versions must use `major.minor.patch` format.

## Publishing

1. Create a ZIP archive containing `package.toml` and the package's `.wws` files.
2. Rename the archive to a `.wwp` file.
3. Open the Registry website and use **Publish your package**.
4. The API validates the ZIP structure and manifest. A valid package is added to the public directory immediately.
5. Users can download the published `.wwp` file from its package card.

The current upload limit is 50 MB. The archive validator also limits entry count and expanded size, and rejects unsafe paths and symbolic links.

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

Package files and the package index are stored in `server/data/` by default. Set `WWP_REGISTRY_DATA` to use another persistent directory.

## Current MVP notes

- Package browsing, search, upload, validation, and downloads are implemented.
- Publishing is currently unauthenticated. Add author authentication and abuse protection before exposing the upload endpoint to the public internet.
- Storage currently uses the server's local filesystem; production deployment must provide persistent storage.
- WWPode CLI integration is planned for a later milestone.
- The repository is under active development; automated tests and production deployment checks are not yet complete.
