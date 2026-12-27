import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Download, QrCode } from "lucide-react";
import { getSession, isCognitoConfigured } from "../lib/auth";

const ANDROID_APK_URL =
  (import.meta.env.VITE_ANDROID_APK_URL as string | undefined)?.trim() ||
  "/downloads/tagmybins-latest.apk";

interface BinItem {
  id: number;
  name: string;
  qty: number;
  value: string;
  status?: string;
  x: number;
  y: number;
  askQuestion: string;
  askAnswer: string;
}

const HERO_BIN_ITEMS: BinItem[] = [
  {
    id: 1,
    name: "LED Headlamp",
    qty: 1,
    value: "$38",
    x: 37,
    y: 41,
    askQuestion: "Do we have a headlamp packed?",
    askAnswer: 'Yes — 1 LED Headlamp in "Camping Tote" [7K9M-2P4X] on Garage / Rack B.',
  },
  {
    id: 2,
    name: "Aluminum Tent Stakes",
    qty: 8,
    value: "$34",
    status: "Out: Mike",
    x: 63,
    y: 39.5,
    askQuestion: "Who borrowed the tent stakes?",
    askAnswer: 'Aluminum Tent Stakes (x8) from [7K9M-2P4X] are currently checked out to Mike.',
  },
  {
    id: 3,
    name: "USB-C Braided Cables",
    qty: 2,
    value: "$26",
    x: 38,
    y: 62,
    askQuestion: "Where are the spare charging cables?",
    askAnswer: '2 USB-C Braided Cables sit bottom-left in "Camping Tote" [7K9M-2P4X].',
  },
  {
    id: 4,
    name: "Stove Fuel Canister",
    qty: 1,
    value: "$14",
    x: 63.5,
    y: 61.5,
    askQuestion: "Do we still have fuel for the camp stove?",
    askAnswer: 'Yes — 1 Stove Fuel Canister is stored in "Camping Tote" [7K9M-2P4X] on Rack B.',
  },
];

type LabelTemplateId = "avery_5163" | "avery_5160" | "thermal_4x6";

interface LabelTemplateSpec {
  id: LabelTemplateId;
  name: string;
  dims: string;
  perSheet: string;
  styleClass: "" | "compact" | "thermal";
  qrSize: number;
}

const LABEL_TEMPLATES: LabelTemplateSpec[] = [
  {
    id: "avery_5163",
    name: "Avery 5163",
    dims: '2" x 4"  (10-up)',
    perSheet: "10 labels / US Letter sheet",
    styleClass: "",
    qrSize: 88,
  },
  {
    id: "avery_5160",
    name: "Avery 5160",
    dims: '1" x 2.6"  (30-up)',
    perSheet: "30 labels / US Letter sheet",
    styleClass: "compact",
    qrSize: 64,
  },
  {
    id: "thermal_4x6",
    name: "Thermal 4x6",
    dims: '4" x 6"  (roll)',
    perSheet: "1 label / thermal page",
    styleClass: "thermal",
    qrSize: 120,
  },
];

const FAQ_ITEMS = [
  {
    q: "Do I have to buy special sticker packs?",
    a: "No. Print Studio generates exact-scale PDFs for standard Avery 5160, 5163, 5164, and 4x6 thermal labels you already own — or photograph bins now and print stickers later.",
  },
  {
    q: "Does the Android app work without cell signal?",
    a: "Yes. Recently viewed bins and search data cache locally on Android. New photos and manual items queue safely offline and sync when you reconnect.",
  },
  {
    q: "How does the direct Android APK install work?",
    a: "Tap Download Android App on your Android phone, open the finished file, and allow installs from your browser when prompted. It is signed and ready to install.",
  },
  {
    q: "Are my bin photos used to train AI models?",
    a: "No. Photos live in private encrypted AWS S3 storage and are sent through Amazon Bedrock solely to list your items and answer your search questions.",
  },
  {
    q: "Can my family share the same inventory?",
    a: "Yes. Create a 7-day invite code in Household & Spaces for Editor access (can scan and update bins) or read-only Viewer access (search, Ask AI, and exports).",
  },
  {
    q: "How do I get help or delete my account?",
    a: "Email hello@tagmybins.app anytime. You can also export CSV/PDF copies or permanently delete your account and owned data from the app or /delete-account.",
  },
];

function resolvePrefixFromCampaign(raw: string | null): string {
  const val = (raw ?? "").toLowerCase().trim();
  if (val === "moving") return "KITCHEN";
  if (val === "holidays" || val === "holiday") return "ATTIC";
  if (val === "insurance") return "TOOLS";
  return "GARAGE";
}

function SampleQrMatrix({ size, seed }: { size: number; seed: string }) {
  const cells = 11;
  const hashBase = Array.from(seed || "TMB").reduce((acc, ch) => acc + ch.charCodeAt(0) * 17, 7);
  const rects: Array<{ x: number; y: number }> = [];

  const inFinder = (r: number, c: number) =>
    (r < 4 && c < 4) || (r < 4 && c >= cells - 4) || (r >= cells - 4 && c < 4);

  for (let r = 0; r < cells; r += 1) {
    for (let c = 0; c < cells; c += 1) {
      if (inFinder(r, c)) continue;
      if (((r * 13 + c * 29 + hashBase) % 11) < 5) {
        rects.push({ x: c, y: r });
      }
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${cells} ${cells}`}
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0 }}
    >
      <rect width={cells} height={cells} fill="#ffffff" />
      <rect x="0" y="0" width="3" height="3" fill="#171614" />
      <rect x="0.5" y="0.5" width="2" height="2" fill="#ffffff" />
      <rect x="1" y="1" width="1" height="1" fill="#171614" />
      <rect x={cells - 3} y="0" width="3" height="3" fill="#171614" />
      <rect x={cells - 2.5} y="0.5" width="2" height="2" fill="#ffffff" />
      <rect x={cells - 2} y="1" width="1" height="1" fill="#171614" />
      <rect x="0" y={cells - 3} width="3" height="3" fill="#171614" />
      <rect x="0.5" y={cells - 2.5} width="2" height="2" fill="#ffffff" />
      <rect x="1" y={cells - 2} width="1" height="1" fill="#171614" />
      {rects.map((pt, i) => (
        <rect
          key={`${pt.x}-${pt.y}-${i}`}
          x={pt.x}
          y={pt.y}
          width="0.92"
          height="0.92"
          fill="#171614"
        />
      ))}
    </svg>
  );
}

export function LandingPage() {
  const [searchParams] = useSearchParams();
  const [activePinId, setActivePinId] = useState<number>(1);
  const [templateId, setTemplateId] = useState<LabelTemplateId>("avery_5163");
  const [labelPrefix, setLabelPrefix] = useState<string>(() =>
    resolvePrefixFromCampaign(searchParams.get("campaign")),
  );
  const isSignedIn = isCognitoConfigured() && Boolean(getSession());

  useEffect(() => {
    setLabelPrefix(resolvePrefixFromCampaign(searchParams.get("campaign")));
  }, [searchParams]);

  const activeItem = HERO_BIN_ITEMS.find((i) => i.id === activePinId) ?? HERO_BIN_ITEMS[0]!;
  const activeTemplate =
    LABEL_TEMPLATES.find((t) => t.id === templateId) ?? LABEL_TEMPLATES[0]!;
  const cleanPrefix = labelPrefix.trim().toUpperCase().slice(0, 16) || "BIN";

  return (
    <div className="ed-shell">
      <header className="ed-header">
        <div className="ed-header-inner">
          <Link to="/" className="brand">
            <span className="brand-mark">
              <QrCode size={15} strokeWidth={2.2} />
            </span>
            <span>TagMyBins</span>
          </Link>
          <nav className="ed-nav" aria-label="Primary navigation">
            <a href="#labels" className="ed-nav-link">
              Labels
            </a>
            <a href="#pricing" className="ed-nav-link">
              Pricing
            </a>
            <a href="#faq" className="ed-nav-link">
              FAQ
            </a>
            <Link to="/studio" className="btn btn-outline btn-sm">
              {isSignedIn ? "Open Studio" : "Sign In"}
            </Link>
          </nav>
        </div>
      </header>

      <main className="ed-main">
        {/* Section 1: Editorial Hero + Real Overhead Bin Photo with Live Pins */}
        <section className="ed-band-hero">
          <div className="ed-hero-grid">
            <div className="ed-hero-copy">
              <div className="ed-catalog-tag">No. 01 — Printable QR &amp; Vision Index</div>
              <h1 className="ed-hero-title">
                Know what is inside every bin <em>before</em> you pull it down.
              </h1>
              <p className="ed-hero-lead">
                Photograph an open tote on Android, print QR labels on standard Avery or thermal
                sheets, and search every box in your house by name, pin, or plain English.
              </p>
              <div className="ed-hero-actions">
                <a
                  href={ANDROID_APK_URL}
                  download="TagMyBins-v1.3.0.apk"
                  className="btn btn-primary ed-btn-lg"
                >
                  <Download size={16} />
                  Download Android App
                </a>
                <Link to="/studio" className="btn btn-outline ed-btn-lg">
                  {isSignedIn ? "Open Print Studio" : "Open Web Studio"}
                  <ArrowRight size={15} />
                </Link>
              </div>
              <p className="ed-hero-note">
                Beta v1.3.0 direct APK · Free Avery 5160, 5163, 5164 &amp; 4x6 thermal PDFs
              </p>
            </div>

            <div className="ed-photo-ledger">
              <div className="ed-photo-bar">
                <span>
                  <strong>Camping Tote</strong> · Garage / Rack B
                </span>
                <span>7K9M-2P4X · $112</span>
              </div>
              <div className="ed-photo-stage">
                <img
                  src="/images/hero-bin.jpg"
                  alt="Overhead view of an open dark storage tote containing a headlamp, tent stakes, braided USB-C cables, and a stove fuel canister"
                  className="ed-photo-img"
                />
                {HERO_BIN_ITEMS.map((item) => {
                  const active = item.id === activePinId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`ed-pin${active ? " active" : ""}`}
                      style={{ left: `${item.x}%`, top: `${item.y}%` }}
                      aria-label={`Inspect pin ${item.id}: ${item.name}`}
                      aria-pressed={active}
                      onClick={() => setActivePinId(item.id)}
                    >
                      {item.id}
                    </button>
                  );
                })}
              </div>
              <div className="ed-ledger-rows">
                {HERO_BIN_ITEMS.map((item) => {
                  const active = item.id === activePinId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`ed-ledger-row${active ? " active" : ""}`}
                      onClick={() => setActivePinId(item.id)}
                    >
                      <span className={`ed-ledger-num${active ? " active" : ""}`}>{item.id}</span>
                      <span className="ed-ledger-name">{item.name}</span>
                      {item.status && <span className="ed-ledger-status">{item.status}</span>}
                      <span className="ed-ledger-meta">
                        x{item.qty} · {item.value}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="ed-ledger-ask">
                <strong>Ask:</strong> &quot;{activeItem.askQuestion}&quot; — {activeItem.askAnswer}
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Interactive Print-at-Home Label Bench */}
        <section id="labels" className="ed-band">
          <div className="ed-bench-grid">
            <div>
              <div className="ed-catalog-tag">No. 02 — Print Studio</div>
              <h2 className="ed-section-title">Print your own stickers. Zero pack lock-in.</h2>
              <p className="ed-body">
                No waiting for pre-printed sheets in the mail. Type a room or category prefix, pick
                a sheet you already keep in the drawer, and print crisp 300 DPI QR labels with
                short backup codes.
              </p>

              <div className="ed-bench-controls">
                <div>
                  <label htmlFor="label-prefix-input" className="ed-field-label">
                    Label Prefix
                  </label>
                  <input
                    id="label-prefix-input"
                    type="text"
                    className="input mono"
                    maxLength={16}
                    value={labelPrefix}
                    onChange={(e) => setLabelPrefix(e.target.value)}
                    placeholder="GARAGE"
                  />
                </div>
                <div>
                  <div className="ed-field-label">Sheet Template</div>
                  <div className="ed-template-stack" role="radiogroup" aria-label="Label template">
                    {LABEL_TEMPLATES.map((tpl) => {
                      const active = tpl.id === templateId;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`ed-template-btn${active ? " active" : ""}`}
                          onClick={() => setTemplateId(tpl.id)}
                        >
                          <span>{tpl.name}</span>
                          <span className="ed-dim">{tpl.dims}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <div className="ed-bench-stage">
              <div className={`ed-label-sticker ${activeTemplate.styleClass}`}>
                <SampleQrMatrix size={activeTemplate.qrSize} seed={`${cleanPrefix}-${templateId}`} />
                <div style={{ minWidth: 0 }}>
                  <div className="ed-label-rule" />
                  <div className="ed-label-prefix">{cleanPrefix}</div>
                  <div className="ed-label-code">7K9M-2P4X</div>
                  <div className="ed-label-url">tagmybins.app/l/7K9M-2P4X</div>
                </div>
              </div>
              <div className="ed-bench-caption">
                <span>
                  {activeTemplate.perSheet} · EC-Q · US Letter 100% scale
                </span>
                <Link to="/studio" className="ed-text-link">
                  Generate full sheet PDF
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Editorial Split — Moving & Offline Storage */}
        <section className="ed-band">
          <div className="ed-split">
            <figure className="ed-split-figure">
              <img
                src="/images/moving-boxes.jpg"
                alt="Three stacked kraft cardboard moving boxes on oak flooring with square black-and-white QR stickers on the upper right corners"
              />
              <figcaption>FIG. 02 — Batch Pack Mode · Rapid QR scan to auto-catalog</figcaption>
            </figure>
            <div>
              <div className="ed-catalog-tag">No. 03 — Moving &amp; Storage</div>
              <h2 className="ed-section-title">
                Pack twenty boxes without handwriting one label.
              </h2>
              <p className="ed-body">
                Handwritten tape says &quot;MISC KITCHEN&quot; and still leaves you cutting open
                five boxes to find a coffee grinder. Batch Pack Mode turns every open box into a
                searchable entry before you close the flaps.
              </p>
              <dl className="ed-spec-list">
                <div className="ed-spec-row">
                  <dt>Batch Pack</dt>
                  <dd>Scan sticker, snap open box, AI names and catalogs items in seconds.</dd>
                </div>
                <div className="ed-spec-row">
                  <dt>Offline Cache</dt>
                  <dd>Browse cached bins and queue photos in basements or metal storage units.</dd>
                </div>
                <div className="ed-spec-row">
                  <dt>Shared Spaces</dt>
                  <dd>Invite partners or roommates as Editors or Viewers with a 7-day code.</dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        {/* Section 4: Editorial Split — Insurance & Check-Out Ledger */}
        <section className="ed-band">
          <div className="ed-split ed-split-reverse">
            <div>
              <div className="ed-catalog-tag">No. 04 — Records &amp; Loans</div>
              <h2 className="ed-section-title">
                A photo-backed home ledger ready when you need it.
              </h2>
              <p className="ed-body">
                Keep optional replacement values, purchase dates, and serial numbers beside the
                actual photo of each tote. Export a clean US Letter PDF or spreadsheet CSV whenever
                you audit your garage or review a policy.
              </p>
              <dl className="ed-spec-list">
                <div className="ed-spec-row">
                  <dt>Valuations</dt>
                  <dd>Track user-supplied estimates, serial numbers, and purchase dates per item.</dd>
                </div>
                <div className="ed-spec-row">
                  <dt>1-Tap Exports</dt>
                  <dd>Download formatted US Letter PDF reports or spreadsheet-safe RFC 4180 CSVs.</dd>
                </div>
                <div className="ed-spec-row">
                  <dt>Check-Out Log</dt>
                  <dd>Mark tools or camping gear as checked out to a neighbor and check them back in.</dd>
                </div>
              </dl>
            </div>
            <figure className="ed-split-figure">
              <img
                src="/images/tools-flatlay.jpg"
                alt="Overhead photograph of an open black utility case neatly holding a yellow cordless drill, two battery packs, a camera lens, and a steel tape measure"
              />
              <figcaption>FIG. 03 — Inventory Ledger · Photo, serials &amp; PDF export</figcaption>
            </figure>
          </div>
        </section>

        {/* Section 5: Calm Spec-Table Pricing */}
        <section id="pricing" className="ed-band">
          <div className="ed-catalog-tag">No. 05 — Plans</div>
          <h2 className="ed-section-title">Simple limits. No sticker lock-in.</h2>
          <p className="ed-body">
            Start free with generous monthly AI limits and unlimited manual bins, household
            sharing, and printable QR sheets.
          </p>
          <div className="ed-table-wrap">
            <table className="ed-plan-table">
              <thead>
                <tr>
                  <th>Capability</th>
                  <th>Free — $0 / month</th>
                  <th>Pro — Planned ($4.99/mo or $39/yr)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Manual bins, items &amp; locations</td>
                  <td>Unlimited</td>
                  <td>Unlimited</td>
                </tr>
                <tr>
                  <td>Printable Avery &amp; thermal QR PDFs</td>
                  <td>Unlimited</td>
                  <td>Unlimited</td>
                </tr>
                <tr>
                  <td>AI photo scans</td>
                  <td>25 / month</td>
                  <td>High-volume monthly allowance</td>
                </tr>
                <tr>
                  <td>Ask Your House AI queries</td>
                  <td>50 / month</td>
                  <td>Expanded monthly allowance</td>
                </tr>
                <tr>
                  <td>Shared workspaces &amp; PDF/CSV export</td>
                  <td>Included</td>
                  <td>Included + priority support</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="ed-plan-actions">
            <Link to="/studio" className="btn btn-dark ed-btn-lg">
              {isSignedIn ? "Open Print Studio" : "Create Free Account"}
              <ArrowRight size={15} />
            </Link>
            <a
              href="mailto:hello@tagmybins.app?subject=TagMyBins%20Pro%20Early%20Access"
              className="ed-text-link"
            >
              Request Pro early access via hello@tagmybins.app
            </a>
          </div>
        </section>

        {/* Section 6: Quiet 2-Column FAQ Ledger */}
        <section id="faq" className="ed-band">
          <div className="ed-catalog-tag">No. 06 — Reference</div>
          <h2 className="ed-section-title">Common questions</h2>
          <div className="ed-faq-grid">
            {FAQ_ITEMS.map((item) => (
              <details key={item.q} className="ed-faq-item">
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <footer className="ed-footer">
        <div className="ed-footer-inner">
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <strong style={{ color: "var(--ink)" }}>TagMyBins</strong>
            <a href="mailto:hello@tagmybins.app" className="ed-text-link">
              hello@tagmybins.app
            </a>
          </div>
          <div className="ed-footer-links">
            <a href={ANDROID_APK_URL} download="TagMyBins-v1.3.0.apk">
              Android App
            </a>
            <Link to="/studio">Print Studio</Link>
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
            <Link to="/delete-account">Delete Account</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
