export default function App() {
  return (
    <main className="page">
      <header className="topbar">
        <a className="brand" href="/">WWPode<span> Registry</span></a>
        <span className="status">Early development</span>
      </header>

      <section className="hero">
        <p className="eyebrow">THE WWScript PACKAGE ECOSYSTEM</p>
        <h1>Packages for<br /><span>WWScript.</span></h1>
        <p className="intro">
          Discover, publish, and share packages built for the WWScript ecosystem.
        </p>
        <div className="actions">
          <a className="primary" href="#packages">Explore packages</a>
          <a className="secondary" href="https://github.com/artemkolba321-spec/WWPode_repo">View source</a>
        </div>
      </section>

      <section className="packages" id="packages">
        <div>
          <p className="eyebrow">PACKAGE DIRECTORY</p>
          <h2>Discover packages</h2>
          <p className="empty">The registry is being prepared. Packages will appear here soon.</p>
        </div>
      </section>

      <footer>WWPode Registry · Built for WWScript</footer>
    </main>
  );
}
