import { useEffect, useState } from "react";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";

export default function App() {
  const [packages, setPackages] = useState([]);
  const [search, setSearch] = useState("");
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("success");

  async function loadPackages(query = "") {
    try {
      const response = await fetch(API_URL + "/api/packages?q=" + encodeURIComponent(query));
      if (!response.ok) throw new Error("Could not load packages");
      const data = await response.json();
      setPackages(data.packages || []);
    } catch {
      setMessage("Cannot connect to the registry API. Start the server and try again.");
      setMessageType("error");
    }
  }

  useEffect(() => {
    loadPackages();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => loadPackages(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  async function publishPackage(event) {
    event.preventDefault();
    if (!file) {
      setMessage("Choose a .wwp file first.");
      setMessageType("error");
      return;
    }

    setUploading(true);
    setMessage("");
    const formData = new FormData();
    formData.append("package", file);

    try {
      const response = await fetch(API_URL + "/api/packages", {
        method: "POST",
        body: formData
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Package upload failed");

      setMessage(data.package.id + " (" + data.package.name + ")@" + data.package.version + " is now public in the registry.");
      setMessageType("success");
      setFile(null);
      event.target.reset();
      await loadPackages(search);
    } catch (error) {
      setMessage(error.message);
      setMessageType("error");
    } finally {
      setUploading(false);
    }
  }

  return (
    <main className="page">
      <header className="topbar">
        <a className="brand" href="/">WWPode<span> Registry</span></a>
        <span className="status">Public package registry</span>
      </header>

      <section className="hero">
        <p className="eyebrow">THE WWScript PACKAGE ECOSYSTEM</p>
        <h1>Packages for<br /><span>WWScript.</span></h1>
        <p className="intro">
          Discover, publish, and share packages built for the WWScript ecosystem.
        </p>
        <div className="actions">
          <a className="primary" href="#packages">Explore packages</a>
          <a className="secondary" href="#publish">Publish a package</a>
        </div>
      </section>

      <section className="publish" id="publish">
        <div>
          <p className="eyebrow">PACKAGE PUBLISHING</p>
          <h2>Publish your package</h2>
          <p className="section-intro">
            Upload a .wwp ZIP archive containing project.toml and the declared WWScript entry file.
            The package is installed and downloaded by its unique project ID. Valid packages become public immediately.
          </p>
        </div>

        <form className="upload-form" onSubmit={publishPackage}>
          <label className="file-picker">
            <span className="file-icon">.WWP</span>
            <span>
              <strong>{file ? file.name : "Choose a package file"}</strong>
              <small>{file ? (file.size / 1024 / 1024).toFixed(2) + " MB" : "ZIP-based .wwp archive · up to 50 MB"}</small>
            </span>
            <input
              type="file"
              accept=".wwp,application/zip,application/x-zip-compressed"
              onChange={(event) => setFile(event.target.files?.[0] || null)}
            />
          </label>
          <button className="primary upload-button" type="submit" disabled={uploading}>
            {uploading ? "Publishing..." : "Publish to registry"}
          </button>
          {message && <p className={"notice " + messageType} role="status">{message}</p>}
          <p className="form-note">The registry validates project.toml, the reverse-DNS project ID, version, and entry file.</p>
        </form>
      </section>

      <section className="packages" id="packages">
        <div className="directory-heading">
          <div>
            <p className="eyebrow">PACKAGE DIRECTORY</p>
            <h2>Discover packages</h2>
          </div>
          <input
            className="search"
            type="search"
            placeholder="Search packages..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        {packages.length === 0 ? (
          <p className="empty">No packages found yet. Publish the first WWP package!</p>
        ) : (
          <div className="package-grid">
            {packages.map((item) => (
              <article className="package-card" key={item.id}>
                <div className="package-card-top">
                  <h3>{item.name}</h3>
                  <code className="package-id">{item.id}</code>
                  <span className="version">v{item.version}</span>
                </div>
                <p>{item.description || "No description provided."}</p>
                <div className="package-card-bottom">
                  <small>Published {new Date(item.publishedAt).toLocaleDateString()}</small>
                  <a href={API_URL + "/api/packages/" + encodeURIComponent(item.id) + "/download"}>Download .wwp ↗</a>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <footer>WWPode Registry · Built for WWScript</footer>
    </main>
  );
}
