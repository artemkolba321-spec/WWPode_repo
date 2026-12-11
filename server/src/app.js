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

async function readIndex() {
  try {
    const parsed = JSON.parse(await fs.readFile(INDEX_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function writeIndex(packages) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const temporaryFile = INDEX_FILE + ".tmp";
  await fs.writeFile(temporaryFile, JSON.stringify(packages, null, 2));
  await fs.rename(temporaryFile, INDEX_FILE);
}

function inspectPackageArchive(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, decodeStrings: true }, (openError, zipfile) => {
      if (openError) return reject(new Error("The .wwp file is not a valid ZIP archive"));

      let entryCount = 0;
      let totalUncompressed = 0;
      let metadata = null;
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
        if (!metadata) return reject(new Error("The archive must contain package.toml in its root"));
        resolve(metadata);
      });

      zipfile.on("entry", (entry) => {
        entryCount += 1;
        totalUncompressed += entry.uncompressedSize || 0;
        const entryName = entry.fileName;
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

        if (entryName === "package.toml") {
          if (metadata) return fail(new Error("The archive contains more than one package.toml"));
          if (entry.uncompressedSize > MAX_MANIFEST_BYTES) return fail(new Error("package.toml is too large"));

          zipfile.openReadStream(entry, (streamError, stream) => {
            if (streamError) return fail(new Error("Could not read package.toml"));
            const chunks = [];
            let size = 0;
            stream.on("data", (chunk) => {
              size += chunk.length;
              if (size > MAX_MANIFEST_BYTES) {
                stream.destroy();
                return fail(new Error("package.toml is too large"));
              }
              chunks.push(chunk);
            });
            stream.on("error", () => fail(new Error("Could not read package.toml")));
            stream.on("end", () => {
              if (settled) return;
              try {
                const manifest = TOML.parse(Buffer.concat(chunks).toString("utf8"));
                const fields = manifest.package && typeof manifest.package === "object"
                  ? { ...manifest, ...manifest.package }
                  : manifest;
                const name = fields.name;
                const version = fields.version;
                const description = fields.description || "";

                if (typeof name !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(name)) {
                  return fail(new Error("package.toml must define a valid package name"));
                }
                if (typeof version !== "string" || !/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
                  return fail(new Error("package.toml must define a version such as 1.0.0"));
                }
                if (typeof description !== "string") {
                  return fail(new Error("The package description must be a string"));
                }

                metadata = { name, version, description: description.slice(0, 500) };
                zipfile.readEntry();
              } catch {
                fail(new Error("package.toml contains invalid TOML"));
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
    const packages = await readIndex();
    const query = String(req.query.q || "").trim().toLowerCase();
    const filtered = query
      ? packages.filter((item) => (item.name + " " + item.description).toLowerCase().includes(query))
      : packages;
    res.json({ packages: filtered, total: filtered.length });
  } catch (error) {
    next(error);
  }
});

app.post("/api/packages", upload.single("package"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Choose a .wwp package file" });
    const metadata = await inspectPackageArchive(req.file.buffer);
    const packages = await readIndex();
    const duplicate = packages.some((item) =>
      item.name.toLowerCase() === metadata.name.toLowerCase() && item.version === metadata.version
    );
    if (duplicate) {
      return res.status(409).json({ error: metadata.name + "@" + metadata.version + " is already published" });
    }

    await fs.mkdir(PACKAGE_DIR, { recursive: true });
    const id = randomUUID();
    const filename = id + ".wwp";
    await fs.writeFile(path.join(PACKAGE_DIR, filename), req.file.buffer, { flag: "wx" });

    const published = {
      id,
      name: metadata.name,
      version: metadata.version,
      description: metadata.description,
      filename,
      size: req.file.size,
      publishedAt: new Date().toISOString()
    };

    try {
      await writeIndex([published, ...packages]);
    } catch (error) {
      await fs.unlink(path.join(PACKAGE_DIR, filename)).catch(() => {});
      throw error;
    }

    res.status(201).json({ package: published });
  } catch (error) {
    if (
      error.message?.includes("ZIP") ||
      error.message?.includes("package.toml") ||
      error.message?.includes("archive") ||
      error.message?.includes("package name") ||
      error.message?.includes("version") ||
      error.message?.includes("description")
    ) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

app.get("/api/packages/:id/download", async (req, res, next) => {
  try {
    const packages = await readIndex();
    const item = packages.find((entry) => entry.id === req.params.id);
    if (!item) return res.status(404).json({ error: "Package not found" });
    res.download(path.join(PACKAGE_DIR, item.filename), item.name + "-" + item.version + ".wwp");
  } catch (error) {
    next(error);
  }
});

app.use((error, req, res, next) => {
  const status = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
  res.status(status).json({ error: error.message || "Request failed" });
});

await fs.mkdir(PACKAGE_DIR, { recursive: true });
app.listen(PORT, () => {
  console.log("WWPode Registry API listening on port " + PORT);
});
