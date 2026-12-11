import express from "express";
import cors from "cors";
import multer from "multer";
import * as TOML from "@iarna/toml";
import yauzl from "yauzl";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
const PORT = process.env.PORT || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(process.env.WWP_REGISTRY_DATA || path.join(__dirname, "../data"));
const PACKAGE_DIR = path.join(DATA_DIR, "packages");
const INDEX_FILE = path.join(DATA_DIR, "packages.json");
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const MAX_ENTRIES = 1000;
const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(new RegExp("/+$"), "");
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const SUPABASE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || "pkg";
const PACKAGE_ID_PATTERN = /^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z][A-Za-z0-9-]*)+$/;
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

app.use(cors());
app.use(express.json({ limit: "1mb" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (req, file, callback) => {
    if (path.extname(file.originalname).toLowerCase() !== ".wwp") {
      return callback(new Error("Only .wwp package files are accepted"));
    }
    callback(null, true);
  }
});

function supabaseEnabled() {
  return Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
}

function storageObjectUrl(key) {
  const encodedKey = key.split("/").map((part) => encodeURIComponent(part)).join("/");
  return SUPABASE_URL + "/storage/v1/object/" + encodeURIComponent(SUPABASE_BUCKET) + "/" + encodedKey;
}

async function supabaseStorageRequest(method, key, body, contentType = "application/octet-stream", upsert = false) {
  if (!supabaseEnabled()) throw new Error("Supabase Storage is not configured");
  const headers = {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: "Bearer " + SUPABASE_SERVICE_ROLE_KEY
  };
  if (body !== undefined) {
    headers["Content-Type"] = contentType;
    if (upsert) headers["x-upsert"] = "true";
  }
  const response = await fetch(storageObjectUrl(key), { method, headers, body });
  if (!response.ok) {
    const details = await response.text();
    const error = new Error("Supabase Storage request failed (" + response.status + "): " + details);
    error.status = response.status;
    throw error;
  }
  return response;
}

async function readLocalIndex() {
  try {
    const parsed = JSON.parse(await fs.readFile(INDEX_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function readIndex() {
  if (supabaseEnabled()) {
    try {
      const response = await supabaseStorageRequest("GET", "_registry/packages.json");
      const parsed = await response.json();
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      if (error.status !== 404) throw error;
      // One-time migration from the previous Render/local-filesystem registry.
      const legacyPackages = await readLocalIndex();
      const migrated = [];
      for (const item of legacyPackages) {
        if (item.storageKey || !item.filename) {
          migrated.push(item);
          continue;
        }
        try {
          const bytes = await fs.readFile(path.join(PACKAGE_DIR, item.filename));
          const key = "packages/" + item.id + "/" + item.version + ".wwp";
          await supabaseStorageRequest("POST", key, bytes, "application/octet-stream", true);
          migrated.push({ ...item, storageKey: key });
        } catch (migrationError) {
          console.warn("Could not migrate legacy package " + item.id + "@" + item.version + ": " + migrationError.message);
          migrated.push(item);
        }
      }
      await writeIndex(migrated);
      return migrated;
    }
  }
  return readLocalIndex();
}

async function writeIndex(packages) {
  if (supabaseEnabled()) {
    await supabaseStorageRequest(
      "POST",
      "_registry/packages.json",
      Buffer.from(JSON.stringify(packages, null, 2)),
      "application/json",
      true
    );
    return;
  }
  await fs.mkdir(DATA_DIR, { recursive: true });
  const temporaryFile = INDEX_FILE + ".tmp";
  await fs.writeFile(temporaryFile, JSON.stringify(packages, null, 2));
  await fs.rename(temporaryFile, INDEX_FILE);
}

function compareVersions(left, right) {
  const a = left.split(/[.+-]/).slice(0, 3).map(Number);
  const b = right.split(/[.+-]/).slice(0, 3).map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return left.localeCompare(right);
}

function latestPackages(packages) {
  const latest = new Map();
  for (const item of packages) {
    const current = latest.get(item.id);
    if (!current || compareVersions(item.version, current.version) > 0) {
      latest.set(item.id, item);
    }
  }
  return [...latest.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function inspectPackageArchive(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, decodeStrings: true }, (openError, zipfile) => {
      if (openError) return reject(new Error("The .wwp file is not a valid ZIP archive"));

      let entryCount = 0;
      let totalUncompressed = 0;
      let metadata = null;
      let hasEntryFile = false;
      const entryNames = new Set();
      let settled = false;

      const fail = (error) => {
        if (settled) return;
        settled = true;
        zipfile.close();
        reject(error);
      };

      zipfile.on("error", () => fail(new Error("Could not read the package archive")));
      zipfile.on("end", () => {
        if (settled) return;
        settled = true;
        if (!metadata) return reject(new Error("The archive must contain project.toml in its root"));
        if (!hasEntryFile) return reject(new Error("The package entry file declared by project.entry was not found"));
        resolve(metadata);
      });

      zipfile.on("entry", (entry) => {
        entryCount += 1;
        totalUncompressed += entry.uncompressedSize || 0;
        const entryName = entry.fileName;
        entryNames.add(entryName);
        const parts = entryName.split("/");
        const unixMode = (entry.externalFileAttributes >>> 16) & 0xF000;
        const isSymlink = unixMode === 0xA000;

        if (
          entryCount > MAX_ENTRIES ||
          totalUncompressed > MAX_UNCOMPRESSED_BYTES ||
          entryName.startsWith("/") ||
          entryName.startsWith("\\\\") ||
          /^[a-zA-Z]:/.test(entryName) ||
          parts.includes("..") ||
          entryName.includes("\\") ||
          isSymlink ||
          ((entry.compressedSize || 0) === 0 && (entry.uncompressedSize || 0) > 1024 * 1024) ||
          ((entry.compressedSize || 0) > 0 && entry.uncompressedSize / entry.compressedSize > 200)
        ) {
          return fail(new Error("The archive contains an unsafe path or exceeds package safety limits"));
        }

        if (metadata && entryName === metadata.entry) hasEntryFile = true;

        if (entryName === "project.toml") {
          if (metadata) return fail(new Error("The archive contains more than one project.toml"));
          if (entry.uncompressedSize > MAX_MANIFEST_BYTES) return fail(new Error("project.toml is too large"));

          zipfile.openReadStream(entry, (streamError, stream) => {
            if (streamError) return fail(new Error("Could not read project.toml"));
            const chunks = [];
            let size = 0;
            stream.on("data", (chunk) => {
              size += chunk.length;
              if (size > MAX_MANIFEST_BYTES) {
                stream.destroy();
                return fail(new Error("project.toml is too large"));
              }
              chunks.push(chunk);
            });
            stream.on("error", () => fail(new Error("Could not read project.toml")));
            stream.on("end", () => {
              if (settled) return;
              try {
                const manifest = TOML.parse(Buffer.concat(chunks).toString("utf8"));
                const project = manifest.project;
                if (!project || typeof project !== "object") {
                  return fail(new Error("project.toml must contain a [project] table"));
                }

                const id = project.id;
                const name = project.name;
                const version = project.version;
                const description = project.description || "";
                const entryPoint = project.entry || "main.wws";

                if (typeof id !== "string" || !PACKAGE_ID_PATTERN.test(id)) {
                  return fail(new Error("project.toml [project].id must be a reverse-DNS package ID, for example org.example.my-package"));
                }
                if (typeof name !== "string" || !name.trim() || name.length > 100) {
                  return fail(new Error("project.toml [project].name must be a non-empty package name"));
                }
                if (typeof version !== "string" || !VERSION_PATTERN.test(version)) {
                  return fail(new Error("project.toml [project].version must be a valid version such as 1.0.0"));
                }
                if (typeof description !== "string") {
                  return fail(new Error("The project description must be a string"));
                }
                if (
                  typeof entryPoint !== "string" ||
                  !entryPoint.endsWith(".wws") ||
                  entryPoint.startsWith("/") ||
                  entryPoint.includes("\\") ||
                  entryPoint.split("/").includes("..")
                ) {
                  return fail(new Error("project.toml [project].entry must be a safe relative .wws path"));
                }

                metadata = {
                  id,
                  name: name.trim(),
                  version,
                  description: description.slice(0, 500),
                  entry: entryPoint
                };
                if (entryNames.has(entryPoint)) hasEntryFile = true;
                zipfile.readEntry();
              } catch {
                fail(new Error("project.toml contains invalid TOML"));
              }
            });
          });
        } else {
          zipfile.readEntry();
        }
      });

      zipfile.readEntry();
    });
  });
}

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: "wwpode-registry" });
});

app.get("/api/packages", async (req, res, next) => {
  try {
    const packages = latestPackages(await readIndex());
    const query = String(req.query.q || "").trim().toLowerCase();
    const filtered = query
      ? packages.filter((item) => (item.id + " " + item.name + " " + item.description).toLowerCase().includes(query))
      : packages;
    res.json({ packages: filtered, total: filtered.length });
  } catch (error) {
    next(error);
  }
});

async function handlePackageUpload(req, res, next) {
  try {
    if (!req.file) return res.status(400).json({ error: "Choose a .wwp package file" });
    const metadata = await inspectPackageArchive(req.file.buffer);
    const packages = await readIndex();
    const existing = packages.find((item) => item.id === metadata.id && item.version === metadata.version);
    const replacing = req.method === "PUT";
    if (replacing && !existing) {
      return res.status(404).json({ error: metadata.id + "@" + metadata.version + " has not been published yet" });
    }
    if (!replacing && existing) {
      return res.status(409).json({ error: metadata.id + "@" + metadata.version + " is already published" });
    }

    let storageKey;
    let filename;
    if (supabaseEnabled()) {
      storageKey = "packages/" + metadata.id + "/" + metadata.version + ".wwp";
      await supabaseStorageRequest(
        "POST",
        storageKey,
        req.file.buffer,
        "application/octet-stream",
        replacing
      );
    } else {
      await fs.mkdir(PACKAGE_DIR, { recursive: true });
      filename = randomUUID() + ".wwp";
      await fs.writeFile(path.join(PACKAGE_DIR, filename), req.file.buffer, { flag: "wx" });
    }

    const published = {
      id: metadata.id,
      name: metadata.name,
      version: metadata.version,
      description: metadata.description,
      entry: metadata.entry,
      ...(storageKey ? { storageKey } : { filename }),
      size: req.file.size,
      publishedAt: new Date().toISOString()
    };

    const nextPackages = replacing
      ? [published, ...packages.filter((item) => !(item.id === metadata.id && item.version === metadata.version))]
      : [published, ...packages];
    try {
      await writeIndex(nextPackages);
    } catch (error) {
      if (storageKey && supabaseEnabled()) {
        await supabaseStorageRequest("DELETE", storageKey).catch(() => {});
      } else if (filename) {
        await fs.unlink(path.join(PACKAGE_DIR, filename)).catch(() => {});
      }
      throw error;
    }
    if (existing?.filename) {
      await fs.unlink(path.join(PACKAGE_DIR, existing.filename)).catch(() => {});
    }

    res.status(replacing ? 200 : 201).json({
      package: {
        ...published,
        downloadUrl: "/api/packages/" + encodeURIComponent(published.id) + "/download"
      }
    });
  } catch (error) {
    if (
      error.message?.includes("ZIP") ||
      error.message?.includes("project.toml") ||
      error.message?.includes("archive") ||
      error.message?.includes("package ID") ||
      error.message?.includes("package name") ||
      error.message?.includes("version") ||
      error.message?.includes("description") ||
      error.message?.includes("entry file") ||
      error.message?.includes("relative .wws")
    ) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
}

app.post("/api/packages", upload.single("package"), handlePackageUpload);
app.put("/api/packages", upload.single("package"), handlePackageUpload);

app.get("/api/packages/:id/download", async (req, res, next) => {
  try {
    const packages = await readIndex();
    const versions = packages
      .filter((entry) => entry.id === req.params.id)
      .sort((a, b) => compareVersions(b.version, a.version));
    const item = versions[0];
    if (!item) return res.status(404).json({ error: "Package ID not found" });
    const downloadName = item.id.replaceAll(".", "-") + "-" + item.version + ".wwp";
    if (item.storageKey && supabaseEnabled()) {
      const response = await supabaseStorageRequest("GET", item.storageKey);
      const bytes = Buffer.from(await response.arrayBuffer());
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Length", bytes.length);
      res.setHeader("Content-Disposition", 'attachment; filename="' + downloadName + '"');
      return res.send(bytes);
    }
    if (!item.filename) return res.status(503).json({ error: "Package archive is not available in configured storage" });
    return res.download(path.join(PACKAGE_DIR, item.filename), downloadName);
  } catch (error) {
    next(error);
  }
});

app.use((error, req, res, next) => {
  const status = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
  res.status(status).json({ error: error.message || "Request failed" });
});

if (!supabaseEnabled()) {
  await fs.mkdir(PACKAGE_DIR, { recursive: true });
  console.warn("Supabase Storage is not configured; using local filesystem storage.");
} else {
  console.log("WWPode Registry package storage: Supabase bucket '" + SUPABASE_BUCKET + "'");
}
app.listen(PORT, () => {
  console.log("WWPode Registry API listening on port " + PORT);
});
