import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  Camera,
  Check,
  FileText,
  Mail,
  MessageSquare,
  Printer,
  QrCode,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
  WifiOff,
  Zap,
} from "lucide-react";
import { getSession, isCognitoConfigured } from "../lib/auth";

type DemoScenarioId = "garage" | "moving" | "holidays";
type CampaignId = "moving" | "garage" | "insurance" | "holidays";

interface DemoItem {
  id: number;
  name: string;
  qty: number;
  value: string;
  status?: string;
  box: { x: number; y: number; w: number; h: number; fill: string; stroke: string; shape: "rect" | "circle" };
  pin: { x: number; y: number };
}

interface DemoScenario {
  id: DemoScenarioId;
  tabLabel: string;
  binTitle: string;
  shortCode: string;
  location: string;
  totalValue: string;
  question: string;
  answer: string;
  items: DemoItem[];
}

const DEMO_SCENARIOS: DemoScenario[] = [
  {
    id: "garage",
    tabLabel: "Garage Tote",
    binTitle: "Camping & Trail Gear",
    shortCode: "7K9M-2P4X",
    location: "Garage / Rack B",
    totalValue: "$418",
    question: "Where are the spare headlamps and fuel canister?",
    answer:
      'Found 2 LED Headlamps and 1 Camp Stove Fuel Canister in "Camping & Trail Gear" [7K9M-2P4X] on Garage / Rack B. Tent Stakes are checked out to Mike.',
    items: [
      {
        id: 1,
        name: "LED Headlamps",
        qty: 2,
        value: "$68",
        box: { x: 26, y: 34, w: 122, h: 74, fill: "#e6dfd2", stroke: "#bfb6a6", shape: "rect" },
        pin: { x: 87, y: 71 },
      },
      {
        id: 2,
        name: "Aluminum Tent Stakes",
        qty: 8,
        value: "$34",
        status: "Out: Mike",
        box: { x: 168, y: 28, w: 136, h: 86, fill: "#e4eff2", stroke: "#9ec0c9", shape: "rect" },
        pin: { x: 236, y: 71 },
      },
      {
        id: 3,
        name: "USB-C Braided Cables",
        qty: 3,
        value: "$46",
        box: { x: 34, y: 126, w: 132, h: 74, fill: "#f2ece1", stroke: "#cfc5b4", shape: "rect" },
        pin: { x: 100, y: 163 },
      },
      {
        id: 4,
        name: "Stove Fuel Canister",
        qty: 1,
        value: "$270",
        box: { x: 192, y: 130, w: 96, h: 72, fill: "#f8e9e3", stroke: "#dfb1a2", shape: "circle" },
        pin: { x: 240, y: 166 },
      },
    ],
  },
  {
    id: "moving",
    tabLabel: "Moving Box",
    binTitle: "Kitchen Essentials #04",
    shortCode: "MV4Q-9R2L",
    location: "New House / Kitchen",
    totalValue: "$645",
    question: "Which moving box has the coffee grinder and knife block?",
    answer:
      'Both are inside "Kitchen Essentials #04" [MV4Q-9R2L] in New House / Kitchen. Also packed in that box: 6 Ceramic Plates and Spice Rack.',
    items: [
      {
        id: 1,
        name: "Burr Coffee Grinder",
        qty: 1,
        value: "$195",
        box: { x: 28, y: 30, w: 118, h: 82, fill: "#e6dfd2", stroke: "#bfb6a6", shape: "rect" },
        pin: { x: 87, y: 71 },
      },
      {
        id: 2,
        name: "Chef Knife Block Set",
        qty: 1,
        value: "$280",
        box: { x: 166, y: 34, w: 136, h: 74, fill: "#f8e9e3", stroke: "#dfb1a2", shape: "rect" },
        pin: { x: 234, y: 71 },
      },
      {
        id: 3,
        name: "Ceramic Dinner Plates",
        qty: 6,
        value: "$110",
        box: { x: 36, y: 130, w: 114, h: 72, fill: "#e4eff2", stroke: "#9ec0c9", shape: "circle" },
        pin: { x: 93, y: 166 },
      },
      {
        id: 4,
        name: "Glass Spice Jars",
        qty: 12,
        value: "$60",
        box: { x: 176, y: 128, w: 122, h: 74, fill: "#f2ece1", stroke: "#cfc5b4", shape: "rect" },
        pin: { x: 237, y: 165 },
      },
    ],
  },
  {
    id: "holidays",
    tabLabel: "Holiday Decor",
    binTitle: "Mantle & Tree Lights",
    shortCode: "HL8T-3K6W",
    location: "Attic / West Wall",
    totalValue: "$235",
    question: "Do we still have warm-white LED lights and garland?",
    answer:
      'Yes. "Mantle & Tree Lights" [HL8T-3K6W] on Attic / West Wall has 4 strands of Warm-White LED Lights and 2 Cedar Garland coils ready to hang.',
    items: [
      {
        id: 1,
        name: "Warm-White LED Strands",
        qty: 4,
        value: "$80",
        box: { x: 28, y: 34, w: 130, h: 76, fill: "#f8e9e3", stroke: "#dfb1a2", shape: "rect" },
        pin: { x: 93, y: 72 },
      },
      {
        id: 2,
        name: "Glass Ornament Box",
        qty: 24,
        value: "$75",
        box: { x: 176, y: 30, w: 128, h: 80, fill: "#e6dfd2", stroke: "#bfb6a6", shape: "rect" },
        pin: { x: 240, y: 70 },
      },
      {
        id: 3,
        name: "Cedar Mantle Garland",
        qty: 2,
        value: "$52",
        box: { x: 30, y: 128, w: 134, h: 72, fill: "#e4eff2", stroke: "#9ec0c9", shape: "rect" },
        pin: { x: 97, y: 164 },
      },
      {
        id: 4,
        name: "Brass Stocking Hooks",
        qty: 5,
        value: "$28",
        box: { x: 186, y: 130, w: 112, h: 70, fill: "#f2ece1", stroke: "#cfc5b4", shape: "circle" },
        pin: { x: 242, y: 165 },
      },
    ],
  },
];

interface CampaignStory {
  id: CampaignId;
  tabLabel: string;
  eyebrow: string;
  title: string;
  problem: string;
  result: string;
  metric: string;
  cta: string;
}

const CAMPAIGN_STORIES: CampaignStory[] = [
  {
    id: "moving",
    tabLabel: "Moving & Storage",
    eyebrow: "RAPID-FIRE BATCH PACKING",
    title: "Pack 20 moving boxes without handwriting a single label.",
    problem:
      "Marker labels smudge, run out of space, and still leave you opening eight boxes to find one coffee maker on night one.",
    result:
      "Turn on Batch Pack Mode on Android: scan a pre-printed QR sticker, snap the open box, and let Amazon Nova auto-name the box and catalog every visible item.",
    metric: "Under 15 seconds per box",
    cta: "Print Moving Label Sheets",
  },
  {
    id: "garage",
    tabLabel: "Garage & Attic",
    eyebrow: "STOP GARAGE ROULETTE",
    title: "See inside every opaque tote before pulling it off the top shelf.",
    problem:
      "You know you bought spare tent stakes and an extra extension cord last summer, so you buy duplicates instead of tearing down three stacks of bins.",
    result:
      "Point your camera at the lid sticker or ask your catalog by keyword—even with typos—to pull up the exact photo, numbered pins, and shelf location.",
    metric: "Zero duplicate buys",
    cta: "Catalog Your First Tote",
  },
  {
    id: "insurance",
    tabLabel: "Home Insurance",
    eyebrow: "DOCUMENTATION IN MINUTES",
    title: "Build a photo-backed home inventory report for insurance peace of mind.",
    problem:
      "Most homeowners only realize they lack photos, serial numbers, and estimated replacement values after a storm, fire, or break-in.",
    result:
      "Track optional values, purchase dates, and serial numbers on any item, then export a clean US Letter PDF or RFC 4180 CSV spreadsheet in one tap.",
    metric: "PDF + CSV in 1 tap",
    cta: "Start Your Inventory Vault",
  },
  {
    id: "holidays",
    tabLabel: "Shared Households",
    eyebrow: "MULTI-USER ACCESS",
    title: "End the 'Honey, where did you put the...' text thread for good.",
    problem:
      "When one person packs the attic or lends a drill to a neighbor, nobody else in the house knows where it ended up.",
    result:
      "Invite family or roommates as Editors or read-only Viewers with a 7-day code, and log who borrowed an item with one-tap Check-Out and Check-In.",
    metric: "Shared household spaces",
    cta: "Create a Household Space",
  },
];

const FEATURE_CARDS = [
  {
    icon: Sparkles,
    title: "Interactive AI Photo Pins",
    body: "Amazon Nova Pro identifies items and drops normalized bounding-box pins directly on your bin photo. Tap any empty spot to add manual pins.",
  },
  {
    icon: Zap,
    title: "Rapid-Fire Batch Packing",
    body: "Built for moving day. Scan sticker, snap photo, auto-name bin, save items, and move straight to the next tote with Android crash recovery.",
  },
  {
    icon: MessageSquare,
    title: "Ask Your House AI",
    body: "Ask natural-language questions like 'Do we have spare headlamps?' and get concise answers citing exact bin names, codes, and borrowers.",
  },
  {
    icon: FileText,
    title: "Insurance PDF & CSV Export",
    body: "Add estimated values, serial numbers, and purchase dates to export photo-backed US Letter valuation reports or spreadsheet-safe CSVs.",
  },
  {
    icon: Users,
    title: "Shared Household Workspaces",
    body: "Separate Home, Garage, and Storage Unit spaces. Invite partners, roommates, or helpers as Editors or read-only Viewers with invite codes.",
  },
  {
    icon: WifiOff,
    title: "Offline Basement & Garage Cache",
    body: "No signal in the storage unit? Browse cached bins, search locally, and queue photos or edits to sync automatically when you reconnect.",
  },
];

const FAQ_ITEMS = [
  {
    q: "Do I have to buy special stickers from you?",
    a: "No. TagMyBins Print Studio generates exact-scale PDF sheets for standard Avery 5160 (30-up), Avery 5163 (10-up), Avery 5164 (6-up), and 4x6 thermal shipping printers—or you can snap a bin first and attach a sticker later.",
  },
  {
    q: "Does the Android app work offline in basements or storage units?",
    a: "Yes. Recently viewed bins and search data are cached on your Android device, and new photos or manual items queue safely offline until you have signal again.",
  },
  {
    q: "Are my photos used to train AI models?",
    a: "No. Container photos are stored privately in encrypted AWS S3 storage with short-lived pre-signed URLs and processed through Amazon Bedrock solely to catalog your items and answer your questions.",
  },
  {
    q: "Can I share my bins with my spouse or roommates?",
    a: "Yes. Generate a 7-day invite code in Household & Spaces for Editor access (can scan and update items) or Viewer access (read-only search, Ask AI, and exports).",
  },
  {
    q: "Can I export or delete all of my data?",
    a: "Yes. Export your full inventory as PDF or CSV anytime, and permanently delete your login, owned workspaces, photos, and labels from the app or our public Account Deletion page.",
  },
  {
    q: "How do I reach support or share feedback?",
    a: "Email hello@tagmybins.app anytime with questions about printing templates, Android builds, or feature requests.",
  },
];

function resolveCampaignParam(raw: string | null): {
  demo: DemoScenarioId;
  campaign: CampaignId;
} {
  const val = (raw ?? "").toLowerCase().trim();
  if (val === "moving") return { demo: "moving", campaign: "moving" };
  if (val === "holidays" || val === "holiday") return { demo: "holidays", campaign: "holidays" };
  if (val === "insurance") return { demo: "garage", campaign: "insurance" };
  return { demo: "garage", campaign: "garage" };
}

export function LandingPage() {
  const [searchParams] = useSearchParams();
  const initial = resolveCampaignParam(searchParams.get("campaign"));
  const [activeDemoId, setActiveDemoId] = useState<DemoScenarioId>(initial.demo);
  const [activePinId, setActivePinId] = useState<number>(1);
  const [activeCampaignId, setActiveCampaignId] = useState<CampaignId>(initial.campaign);
  const isSignedIn = isCognitoConfigured() && Boolean(getSession());

  useEffect(() => {
    const next = resolveCampaignParam(searchParams.get("campaign"));
    setActiveDemoId(next.demo);
    setActiveCampaignId(next.campaign);
    setActivePinId(1);
  }, [searchParams]);

  const demo = DEMO_SCENARIOS.find((s) => s.id === activeDemoId) ?? DEMO_SCENARIOS[0]!;
  const campaign = CAMPAIGN_STORIES.find((c) => c.id === activeCampaignId) ?? CAMPAIGN_STORIES[0]!;

  return (
    <div className="landing-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">
            <span className="brand-mark">
              <QrCode size={16} strokeWidth={2.4} />
            </span>
            <span>TagMyBins</span>
          </Link>
          <nav className="nav-links" aria-label="Landing navigation">
            <a href="#how-it-works" className="nav-link landing-nav-anchor">
              How it Works
            </a>
            <a href="#features" className="nav-link landing-nav-anchor">
              Features
            </a>
            <a href="#pricing" className="nav-link landing-nav-anchor">
              Pricing
            </a>
            <a href="#faq" className="nav-link landing-nav-anchor">
              FAQ
            </a>
            <Link to="/studio" className="btn btn-primary btn-sm" style={{ marginLeft: 4 }}>
              {isSignedIn ? "Open Studio" : "Start Free"}
              <ArrowRight size={14} />
            </Link>
          </nav>
        </div>
      </header>

      <main className="landing-main">
        {/* Hero + Interactive Demo */}
        <section className="hero-section">
          <div className="hero-copy">
            <div className="page-eyebrow">Android + Web Print Studio | Amazon Nova AI</div>
            <h1 className="hero-title">
              Snap a bin. Print a sticker. Find anything in 3 seconds.
            </h1>
            <p className="hero-subtitle">
              Turn opaque garage totes, moving boxes, and attic bins into a searchable visual
              catalog. Print QR labels on ordinary Avery or thermal sheets, let AI list what is
              inside, and stop opening five boxes to find one thing.
            </p>
            <div className="hero-cta-row">
              <Link to="/studio" className="btn btn-primary landing-cta-lg">
                {isSignedIn ? "Open Print Studio" : "Start Cataloging Free"}
                <ArrowRight size={16} />
              </Link>
              <a href="#demo" className="btn btn-outline landing-cta-lg">
                Try Interactive Demo
              </a>
            </div>
            <div className="hero-trust-row">
              <span className="trust-item">
                <Check size={14} strokeWidth={2.5} />
                Avery 5160 / 5163 / 5164 &amp; 4x6 thermal
              </span>
              <span className="trust-item">
                <Check size={14} strokeWidth={2.5} />
                No proprietary hardware
              </span>
              <span className="trust-item">
                <Check size={14} strokeWidth={2.5} />
                Offline-ready Android app
              </span>
            </div>
          </div>

          <div id="demo" className="demo-card card">
            <div className="demo-card-top">
              <div className="demo-tab-row" role="tablist" aria-label="Demo bin scenarios">
                {DEMO_SCENARIOS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    aria-selected={s.id === demo.id}
                    className={`demo-tab${s.id === demo.id ? " active" : ""}`}
                    onClick={() => {
                      setActiveDemoId(s.id);
                      setActivePinId(1);
                    }}
                  >
                    {s.tabLabel}
                  </button>
                ))}
              </div>
              <span className="badge badge-dark mono">{demo.shortCode}</span>
            </div>

            <div className="demo-bin-header">
              <div>
                <div className="demo-bin-title">{demo.binTitle}</div>
                <div className="demo-bin-meta">
                  {demo.location} | Est. value {demo.totalValue}
                </div>
              </div>
              <span className="badge badge-teal">AI Cataloged</span>
            </div>

            <div className="demo-stage">
              <svg
                viewBox="0 0 330 230"
                className="demo-svg"
                role="img"
                aria-label={`${demo.binTitle} interactive photo pin diagram`}
              >
                <rect x="4" y="4" width="322" height="222" rx="14" fill="#f5f2eb" stroke="#d8d1c5" strokeWidth="2" />
                <rect x="14" y="14" width="302" height="202" rx="10" fill="#ffffff" stroke="#bfb6a6" strokeWidth="1.5" strokeDasharray="5 4" />
                {demo.items.map((item) => {
                  const active = item.id === activePinId;
                  return (
                    <g
                      key={item.id}
                      style={{ cursor: "pointer" }}
                      onClick={() => setActivePinId(item.id)}
                    >
                      {item.box.shape === "rect" ? (
                        <rect
                          x={item.box.x}
                          y={item.box.y}
                          width={item.box.w}
                          height={item.box.h}
                          rx="10"
                          fill={item.box.fill}
                          stroke={active ? "#c34f2b" : item.box.stroke}
                          strokeWidth={active ? 2.8 : 1.5}
                        />
                      ) : (
                        <ellipse
                          cx={item.box.x + item.box.w / 2}
                          cy={item.box.y + item.box.h / 2}
                          rx={item.box.w / 2}
                          ry={item.box.h / 2}
                          fill={item.box.fill}
                          stroke={active ? "#c34f2b" : item.box.stroke}
                          strokeWidth={active ? 2.8 : 1.5}
                        />
                      )}
                      <text
                        x={item.box.x + item.box.w / 2}
                        y={item.box.y + item.box.h - 10}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="700"
                        fill={active ? "#191816" : "#5e5950"}
                      >
                        {item.name.split(" ").slice(0, 2).join(" ")}
                      </text>
                      <circle
                        cx={item.pin.x}
                        cy={item.pin.y - 6}
                        r={active ? 14 : 12}
                        fill={active ? "#c34f2b" : "#191816"}
                        stroke="#ffffff"
                        strokeWidth="2.5"
                      />
                      <text
                        x={item.pin.x}
                        y={item.pin.y - 2}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="800"
                        fill="#ffffff"
                      >
                        {item.id}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="demo-items-list">
              {demo.items.map((item) => {
                const active = item.id === activePinId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`demo-item-row${active ? " active" : ""}`}
                    onClick={() => setActivePinId(item.id)}
                  >
                    <span className={`demo-pin-dot${active ? " active" : ""}`}>{item.id}</span>
                    <span className="demo-item-name">
                      {item.name} <span className="demo-item-qty">x{item.qty}</span>
                    </span>
                    <span className="demo-item-right">
                      {item.status && <span className="demo-item-status">{item.status}</span>}
                      <span className="demo-item-val mono">{item.value}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="demo-ask-box">
              <div className="demo-ask-label">
                <Sparkles size={13} />
                Ask Your House AI: &quot;{demo.question}&quot;
              </div>
              <p className="demo-ask-answer">{demo.answer}</p>
            </div>
          </div>
        </section>

        {/* 3-Step How It Works */}
        <section id="how-it-works" className="landing-section">
          <div className="section-heading">
            <div className="page-eyebrow">How It Works</div>
            <h2 className="section-title">From cluttered tote to searchable catalog in under a minute</h2>
          </div>
          <div className="steps-grid">
            <div className="step-card card card-pad">
              <div className="step-icon-row">
                <span className="step-num mono">01</span>
                <Camera size={18} className="step-icon" />
              </div>
              <h3 className="card-heading">Snap an open bin</h3>
              <p className="card-copy">
                Take one photo (or add a second angle). Amazon Nova identifies items, estimates
                quantities, and places interactive pins right on the photo.
              </p>
            </div>
            <div className="step-card card card-pad">
              <div className="step-icon-row">
                <span className="step-num mono">02</span>
                <Printer size={18} className="step-icon" />
              </div>
              <h3 className="card-heading">Print QR sheets at home</h3>
              <p className="card-copy">
                Generate print-ready PDFs for Avery 5160, 5163, 5164, or 4x6 thermal labels with
                short backup codes—or print later after cataloging.
              </p>
            </div>
            <div className="step-card card card-pad">
              <div className="step-icon-row">
                <span className="step-num mono">03</span>
                <Search size={18} className="step-icon" />
              </div>
              <h3 className="card-heading">Scan, search, or ask AI</h3>
              <p className="card-copy">
                Point your Android camera at any sticker, run typo-tolerant hybrid search, or ask
                natural-language questions across your entire home.
              </p>
            </div>
          </div>
        </section>

        {/* Feature Bento Grid */}
        <section id="features" className="landing-section">
          <div className="section-heading">
            <div className="page-eyebrow">Platform Features</div>
            <h2 className="section-title">Built for real garages, basements, and moving days</h2>
          </div>
          <div className="features-grid">
            {FEATURE_CARDS.map((feat) => {
              const Icon = feat.icon;
              return (
                <div key={feat.title} className="card card-pad feature-card">
                  <div className="feature-icon-wrap">
                    <Icon size={18} />
                  </div>
                  <h3 className="card-heading">{feat.title}</h3>
                  <p className="card-copy">{feat.body}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Campaign Use-Case Showcase */}
        <section className="landing-section">
          <div className="section-heading">
            <div className="page-eyebrow">Use Cases</div>
            <h2 className="section-title">One label system for every room and life event</h2>
          </div>
          <div className="campaign-card card">
            <div className="campaign-tabs" role="tablist" aria-label="Use cases">
              {CAMPAIGN_STORIES.map((story) => (
                <button
                  key={story.id}
                  type="button"
                  role="tab"
                  aria-selected={story.id === campaign.id}
                  className={`campaign-tab${story.id === campaign.id ? " active" : ""}`}
                  onClick={() => setActiveCampaignId(story.id)}
                >
                  {story.tabLabel}
                </button>
              ))}
            </div>
            <div className="campaign-body">
              <div className="campaign-copy">
                <div className="page-eyebrow">{campaign.eyebrow}</div>
                <h3 className="campaign-title">{campaign.title}</h3>
                <p className="campaign-text">
                  <strong>The problem:</strong> {campaign.problem}
                </p>
                <p className="campaign-text">
                  <strong>With TagMyBins:</strong> {campaign.result}
                </p>
                <div className="campaign-actions">
                  <Link to="/studio" className="btn btn-primary">
                    {campaign.cta}
                    <ArrowRight size={15} />
                  </Link>
                  <span className="badge badge-teal">{campaign.metric}</span>
                </div>
              </div>
              <div className="campaign-highlights">
                <div className="highlight-tile">
                  <Smartphone size={18} />
                  <div>
                    <strong>Android-first speed</strong>
                    <span>Camera QR scanner + offline cache</span>
                  </div>
                </div>
                <div className="highlight-tile">
                  <Printer size={18} />
                  <div>
                    <strong>Print Studio included</strong>
                    <span>Exact US Letter Avery &amp; 4x6 PDFs</span>
                  </div>
                </div>
                <div className="highlight-tile">
                  <ShieldCheck size={18} />
                  <div>
                    <strong>Private AWS storage</strong>
                    <span>Encrypted at rest and in transit</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="landing-section">
          <div className="section-heading">
            <div className="page-eyebrow">Simple Pricing</div>
            <h2 className="section-title">Start free with real AI cataloging—no sticker lock-in</h2>
          </div>
          <div className="pricing-grid">
            <div className="card card-pad pricing-card">
              <div className="pricing-tier">Free</div>
              <div className="pricing-price">
                $0<span className="pricing-period">/month</span>
              </div>
              <p className="card-copy">
                Everything you need to print smart QR sheets and organize your garage or apartment.
              </p>
              <ul className="pricing-list">
                <li>
                  <Check size={15} /> 25 AI photo scans every month
                </li>
                <li>
                  <Check size={15} /> 50 Ask Your House AI queries every month
                </li>
                <li>
                  <Check size={15} /> Unlimited manual bins, items &amp; locations
                </li>
                <li>
                  <Check size={15} /> Unlimited printable Avery &amp; thermal QR PDFs
                </li>
                <li>
                  <Check size={15} /> Shared household workspaces &amp; CSV/PDF exports
                </li>
              </ul>
              <Link to="/studio" className="btn btn-dark" style={{ width: "100%", marginTop: "auto" }}>
                {isSignedIn ? "Open Print Studio" : "Create Free Account"}
              </Link>
            </div>

            <div className="card card-pad pricing-card pricing-card-pro">
              <div className="pricing-tier-row">
                <span className="pricing-tier" style={{ color: "var(--accent)" }}>
                  Pro
                </span>
                <span className="badge badge-dark">Coming Soon</span>
              </div>
              <div className="pricing-price">
                $4.99<span className="pricing-period">/month or $39/year</span>
              </div>
              <p className="card-copy">
                Designed for big moves, heavy collectors, small workshops, and whole-home insurance
                audits.
              </p>
              <ul className="pricing-list">
                <li>
                  <Check size={15} /> High-volume monthly AI photo scans
                </li>
                <li>
                  <Check size={15} /> Expanded Ask Your House AI queries
                </li>
                <li>
                  <Check size={15} /> Priority multi-photo Rapid-Fire Batch Packing
                </li>
                <li>
                  <Check size={15} /> Dedicated email support at hello@tagmybins.app
                </li>
                <li>
                  <Check size={15} /> Everything included in Free
                </li>
              </ul>
              <a
                href="mailto:hello@tagmybins.app?subject=TagMyBins%20Pro%20Early%20Access"
                className="btn btn-outline"
                style={{ width: "100%", marginTop: "auto" }}
              >
                <Mail size={15} />
                Request Early Access
              </a>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="landing-section">
          <div className="section-heading">
            <div className="page-eyebrow">FAQ</div>
            <h2 className="section-title">Questions before you print your first sheet</h2>
          </div>
          <div className="faq-list">
            {FAQ_ITEMS.map((item) => (
              <details key={item.q} className="faq-item card">
                <summary className="faq-summary">{item.q}</summary>
                <p className="faq-answer">{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* Closing CTA */}
        <section className="closing-cta card">
          <div>
            <h2 className="closing-cta-title">Ready to stop opening five bins to find one item?</h2>
            <p className="closing-cta-sub">
              Print your first QR sheet in 30 seconds or email{" "}
              <a href="mailto:hello@tagmybins.app" className="inline-link">
                hello@tagmybins.app
              </a>{" "}
              with any questions.
            </p>
          </div>
          <Link to="/studio" className="btn btn-primary landing-cta-lg">
            Open Print Studio
            <ArrowRight size={16} />
          </Link>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <strong style={{ color: "var(--ink)" }}>TagMyBins</strong>
            <span>AI Smart QR Labels &amp; Home Inventory</span>
            <a href="mailto:hello@tagmybins.app" className="inline-link">
              hello@tagmybins.app
            </a>
          </div>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            <Link to="/studio">Print Studio</Link>
            <Link to="/privacy">Privacy Policy</Link>
            <Link to="/terms">Terms of Service</Link>
            <Link to="/delete-account">Delete Account</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
