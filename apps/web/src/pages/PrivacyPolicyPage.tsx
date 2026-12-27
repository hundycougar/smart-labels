import { Link } from "react-router-dom";

export function PrivacyPolicyPage() {
  return (
    <article className="card card-pad" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <header style={{ borderBottom: "1px solid var(--border)", paddingBottom: 14 }}>
        <div className="page-eyebrow">Legal &amp; Compliance</div>
        <h1 className="page-title" style={{ fontSize: 28 }}>
          Privacy Policy
        </h1>
        <p className="page-subtitle">Effective Date: December 26, 2026</p>
      </header>

      <section>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>1. Overview</h2>
        <p style={{ margin: 0, lineHeight: 1.65, color: "var(--ink-muted)" }}>
          Smart Labels helps you organize physical storage containers by linking printable QR
          stickers to photos and searchable item inventories. This Privacy Policy explains what
          information we collect, how we use it, and how you can delete your data.
        </p>
      </section>

      <section>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>2. Information We Collect</h2>
        <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.7, color: "var(--ink-muted)" }}>
          <li>
            <strong>Account information:</strong> Your email address and authentication credentials
            managed through Amazon Cognito.
          </li>
          <li>
            <strong>Inventory data:</strong> Container names, locations, QR label codes, item names,
            quantities, categories, tags, notes, check-out recipients, optional serial numbers,
            purchase dates, and user-provided valuation estimates.
          </li>
          <li>
            <strong>Container photos:</strong> Photographs you capture or choose from your device
            gallery to catalog container contents.
          </li>
          <li>
            <strong>Operational telemetry:</strong> Aggregated usage counts (such as API action
            names, timestamps, error status, and latency) used to enforce fair-use AI quotas and
            keep the service reliable.
          </li>
        </ul>
      </section>

      <section>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>3. Camera Permission &amp; Device Access</h2>
        <p style={{ margin: 0, lineHeight: 1.65, color: "var(--ink-muted)" }}>
          The Smart Labels Android app requests access to your device camera solely to scan Smart
          Label QR stickers and photograph container contents. Smart Labels does not request
          microphone or audio recording permissions and does not record video or audio.
        </p>
      </section>

      <section>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>4. AI Processing with Amazon Bedrock</h2>
        <p style={{ margin: 0, lineHeight: 1.65, color: "var(--ink-muted)" }}>
          When you scan a photo or use the Ask Your House assistant, relevant photos or catalog
          snippets are processed through Amazon Bedrock (Amazon Nova and Amazon Titan Embeddings)
          to identify visible items, generate search embeddings, and answer inventory questions.
          Your photos and inventory contents are not used to train foundation models and are not
          sold or shared with advertisers.
        </p>
      </section>

      <section>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>5. Storage &amp; Security</h2>
        <p style={{ margin: 0, lineHeight: 1.65, color: "var(--ink-muted)" }}>
          All data is transmitted over HTTPS (TLS) and stored encrypted at rest in private Amazon
          Web Services (AWS) infrastructure (Amazon Aurora PostgreSQL, Amazon S3 with public access
          blocked, and Amazon Cognito). Access to photos uses short-lived pre-signed URLs scoped to
          your authorized workspace.
        </p>
      </section>

      <section>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>6. Household Workspace Sharing</h2>
        <p style={{ margin: 0, lineHeight: 1.65, color: "var(--ink-muted)" }}>
          If you create an invite code and share a workspace with another person, members you invite
          can view (Viewer role) or view and modify (Editor role) containers, photos, and items in
          that shared workspace. Workspace owners can revoke member access at any time.
        </p>
      </section>

      <section>
        <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>7. Data Retention &amp; Deletion</h2>
        <p style={{ margin: 0, lineHeight: 1.65, color: "var(--ink-muted)" }}>
          Temporary exported PDF and CSV files expire automatically from storage after 24 hours.
          You can permanently delete your account, owned workspaces, containers, items, photos, and
          labels at any time from the mobile app or on our{" "}
          <Link to="/delete-account" style={{ color: "var(--accent)", fontWeight: 700 }}>
            Account Deletion page
          </Link>
          .
        </p>
      </section>
    </article>
  );
}
