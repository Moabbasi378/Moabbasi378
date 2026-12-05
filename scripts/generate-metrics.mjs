import { writeFileSync } from "node:fs";
import { join } from "node:path";

const USERNAME = "Moabbasi378";
const OUTPUT = join(process.cwd(), "github-metrics.svg");

// Visual theme (matches README)
const BG = "#0D1117";
const CARD = "#161B22";
const ACCENT = "#7C8CFF";
const TEXT = "#C9D1D9";
const MUTED = "#8B949E";
const BORDER = "#30363D";

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.error("::error::GITHUB_TOKEN is not set");
  process.exit(1);
}

const headers = {
  Accept: "application/vnd.github+json",
  "User-Agent": "profile-metrics-generator",
  Authorization: `Bearer ${token}`,
};

async function gh(path) {
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub API ${path} failed: ${res.status} ${text}`);
  }
  return res.json();
}

async function graphql(query) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers,
    body: JSON.stringify({ query }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GraphQL failed: ${res.status} ${text}`);
  }
  const data = await res.json();
  if (data.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(data.errors)}`);
  }
  return data;
}

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  }[c]));

// Round a number with optional abbreviation
function fmt(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1) + "k";
  return String(n);
}

// Fetch all pages of a list endpoint
async function fetchAllPages(path) {
  const results = [];
  let page = 1;
  while (true) {
    const data = await gh(`${path}&per_page=100&page=${page}`);
    if (!Array.isArray(data) || data.length === 0) break;
    results.push(...data);
    if (data.length < 100) break;
    page++;
  }
  return results;
}

async function main() {
  // ---- Profile ----
  const user = await gh(`/users/${USERNAME}`);

  // ---- Repositories (all pages) ----
  const repos = await fetchAllPages(
    `/users/${USERNAME}/repos?type=owner&sort=updated`
  );

  const stars = repos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0);
  const forks = repos.reduce((sum, r) => sum + (r.forks_count || 0), 0);
  const watchers = repos.reduce((sum, r) => sum + (r.watchers_count || 0), 0);
  const publicRepos = repos.length;

  // ---- Commit / PR / Issue totals via search API ----
  const [commitsRes, prsRes, issuesRes] = await Promise.all([
    gh(`/search/commits?q=author:${encodeURIComponent(USERNAME)}`),
    gh(`/search/issues?q=author:${encodeURIComponent(USERNAME)}+type:pr`),
    gh(`/search/issues?q=author:${encodeURIComponent(USERNAME)}+type:issue`),
  ]);
  const totalCommits = commitsRes.total_count || 0;
  const totalPRs = prsRes.total_count || 0;
  const totalIssues = issuesRes.total_count || 0;

  // ---- Languages from repo primary language field (avoids per-repo API calls) ----
  const langCounts = new Map();
  for (const repo of repos) {
    if (repo.fork || !repo.language) continue;
    langCounts.set(repo.language, (langCounts.get(repo.language) || 0) + 1);
  }
  const topLangs = [...langCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([lang, count]) => ({ lang, count }));

  const langTotal = topLangs.reduce((sum, l) => sum + l.count, 0) || 1;

  // ---- Contribution calendar via GraphQL (single call) ----
  const gql = `
    {
      user(login: "${USERNAME}") {
        contributionsCollection {
          contributionCalendar {
            weeks {
              contributionDays {
                date
                count
                color
              }
            }
          }
        }
      }
    }
  `;
  let calendarWeeks = [];
  try {
    const gqlData = await graphql(gql);
    calendarWeeks =
      gqlData.data?.user?.contributionsCollection?.contributionCalendar?.weeks ??
      [];
  } catch (err) {
    // Calendar is optional; continue without it on failure
    console.warn(`::warning::${err.message}`);
  }

  // Flatten calendar days
  const calendarDays = calendarWeeks.flatMap((w) =>
    (w.contributionDays || []).map((d) => ({ date: d.date, count: d.count }))
  );
  const maxCount =
    Math.max(...calendarDays.map((d) => d.count), 1) || 1;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const oneYearAgo = new Date(today);
  oneYearAgo.setFullYear(today.getFullYear() - 1);
  const recentDays = calendarDays.filter(
    (d) => new Date(d.date) >= oneYearAgo
  );

  // ---- Build SVG ----
  const width = 920;
  const height = 620;
  const pad = 30;
  const cardW = (width - pad * 3) / 2;

  // Stat cards
  const stats = [
    { label: "Stars", value: fmt(stars), icon: "★" },
    { label: "Commits", value: fmt(totalCommits), icon: "⬬" },
    { label: "Pull Requests", value: fmt(totalPRs), icon: "⎋" },
    { label: "Issues", value: fmt(totalIssues), icon: "◉" },
    { label: "Repositories", value: fmt(publicRepos), icon: "📦" },
    { label: "Forks", value: fmt(forks), icon: "⤓" },
  ];

  const statCards = stats
    .map(
      (s, i) => `
    <g transform="translate(${pad + (i % 2) * (cardW + pad)}, ${60 + Math.floor(i / 2) * 95})">
      <rect x="0" y="0" width="${cardW}" height="80" rx="8" fill="${CARD}" stroke="${BORDER}"/>
      <text x="18" y="26" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="12" fill="${MUTED}">${esc(s.label)}</text>
      <text x="18" y="50" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="20" font-weight="700" fill="${TEXT}">${esc(s.value)}</text>
      <text x="${cardW - 18}" y="26" text-anchor="end" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="12" fill="${ACCENT}">${esc(s.icon)}</text>
    </g>
  `
    )
    .join("");

  // Contribution calendar grid
  const calX = pad;
  const calY = 300;
  const calCell = 10;
  const calGap = 2;
  const calCols = 53;
  const calRows = 7;

  function colorForCount(count) {
    if (count === 0) return "#161B22";
    if (count <= 3) return "#0E4429";
    if (count <= 6) return "#006D32";
    if (count <= 9) return "#26A641";
    return "#39D353";
  }

  const calCells = recentDays.map((d, i) => {
    const col = i % calCols;
    const row = Math.floor(i / calCols);
    const count = d.count || 0;
    const color = colorForCount(count);
    const x = calX + col * (calCell + calGap);
    const y = calY + row * (calCell + calGap);
    return `<rect x="${x}" y="${y}" width="${calCell}" height="${calCell}" rx="2" fill="${color}" />`;
  }).join("");

  // Days of week labels
  const dayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const dayLabelHtml = dayLabels
    .map((label, i) => {
      const y = calY + i * (calCell + calGap) + calCell / 2 + 4;
      return `<text x="${calX - 24}" y="${y}" text-anchor="end" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="10" fill="${MUTED}">${esc(label)}</text>`;
    })
    .join("");

  // Top languages
  const langX = pad + cardW + pad;
  const langY = 300;
  const langW = cardW;
  const langBarH = 26;
  const langBarGap = 8;

  const langBars = topLangs
    .map(
      (l, i) => {
        const y = langY + i * (langBarH + langBarGap);
        const pct = (l.count / langTotal) * 100;
        const barW = Math.max((pct / 100) * (langW - 120), 4);
        const hue = (i * 43) % 360;
        const color = `hsl(${hue}, 70%, 55%)`;
        return `
        <text x="0" y="${y + 18}" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="13" font-weight="600" fill="${TEXT}">${esc(l.lang)}</text>
        <text x="${langW}" y="${y + 18}" text-anchor="end" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="11" fill="${MUTED}">${l.count}</text>
        <rect x="120" y="${y + 4}" width="${langW - 120}" height="8" rx="4" fill="${CARD}"/>
        <rect x="120" y="${y + 4}" width="${barW}" height="8" rx="4" fill="${color}"/>
      `;
      }
    )
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${USERNAME}'s GitHub statistics">
  <defs>
    <style>
      .title { font-family: system-ui,-apple-system,Segoe UI,sans-serif; font-size: 22; font-weight: 700; fill: ${TEXT}; }
      .subtitle { font-family: system-ui,-apple-system,Segoe UI,sans-serif; font-size: 13; fill: ${MUTED}; }
      .section { font-family: system-ui,-apple-system,Segoe UI,sans-serif; font-size: 14; font-weight: 700; fill: ${ACCENT}; }
    </style>
  </defs>
  <rect width="${width}" height="${height}" rx="0" fill="${BG}"/>

  <!-- Header -->
  <text x="${pad}" y="36" class="title">${esc(user.name || USERNAME)}'s GitHub Statistics</text>
  <text x="${pad}" y="56" class="subtitle">Generated automatically via GitHub Actions &bull; Updated daily</text>

  <!-- Stat cards -->
  ${statCards}

  <!-- Contribution calendar -->
  <text x="${pad}" y="280" class="section">Contribution Calendar (Past Year)</text>
  ${dayLabelHtml}
  ${calCells}

  <!-- Top languages -->
  <text x="${langX}" y="280" class="section">Most Used Languages</text>
  ${langBars}

  <!-- Footer -->
  <text x="${pad}" y="${height - 14}" class="subtitle">${esc(user.name || USERNAME)} &bull; ${new Date().toISOString().slice(0, 10)}</text>
</svg>`;

  // Validate SVG structure before writing
  if (!svg.trimStart().startsWith("<svg")) {
    throw new Error("Generated SVG is invalid: missing opening <svg> tag");
  }
  if (!svg.trimEnd().endsWith("</svg>")) {
    throw new Error("Generated SVG is invalid: missing closing </svg> tag");
  }
  const openCount = (svg.match(/<svg[^>]*>/g) || []).length;
  const closeCount = (svg.match(/<\/svg>/g) || []).length;
  if (openCount !== 1 || closeCount !== 1) {
    throw new Error(
      `Generated SVG is invalid: ${openCount} opening and ${closeCount} closing <svg> tags`
    );
  }

  writeFileSync(OUTPUT, svg);
  console.log(
    `Wrote ${OUTPUT}: ${stars} stars, ${totalCommits} commits, ${totalPRs} PRs, ${totalIssues} issues, ${publicRepos} repos, ${topLangs.length} languages`
  );
}

main().catch((err) => {
  console.error(`::error::${err.message}`);
  process.exit(1);
});
