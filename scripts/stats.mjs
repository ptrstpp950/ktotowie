#!/usr/bin/env node
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");

function loadDotEnv(filePath) {
  const env = {};
  if (!existsSync(filePath)) return env;
  for (const rawLine of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
}

const dotEnv = loadDotEnv(resolve(repoRoot, ".env"));
const getEnv = (key, fallback = "") => process.env[key] || dotEnv[key] || fallback;

// CLI args: [--offset 24h | 7d] [--no-color]
const args = process.argv.slice(2);
let offset = "24h";
let useColor = process.stdout.isTTY && !process.env.NO_COLOR;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--no-color") {
    useColor = false;
  } else if (arg === "--offset" && args[i + 1]) {
    offset = args[++i];
  } else if (/^\d+[mhd]$/.test(arg)) {
    offset = arg;
  } else if (arg === "-h" || arg === "--help") {
    console.log("Użycie: node scripts/stats.mjs [--offset 24h|7d|30d] [--no-color]");
    process.exit(0);
  }
}

const APP_INSIGHTS_APP = getEnv("APP_INSIGHTS_APP", "ktotowie-insights");
const APP_INSIGHTS_RG = getEnv("APP_INSIGHTS_RG", "ktotowie");
const STORAGE_ACCOUNT = getEnv("AZURE_STORAGE_ACCOUNT", "ktotowiestorage");
const STORAGE_CONTAINER = getEnv("AZURE_STORAGE_CONTAINER", "ktotowie-data");
const CLERK_SECRET_KEY = getEnv("CLERK_SECRET_KEY", "");

// ANSI styling helpers
const c = useColor
  ? {
      reset: "\x1b[0m",
      bold: "\x1b[1m",
      dim: "\x1b[2m",
      cyan: "\x1b[36m",
      green: "\x1b[32m",
      yellow: "\x1b[33m",
      red: "\x1b[31m",
      magenta: "\x1b[35m",
      blue: "\x1b[34m",
      white: "\x1b[97m",
    }
  : Object.fromEntries(
      ["reset", "bold", "dim", "cyan", "green", "yellow", "red", "magenta", "blue", "white"].map(
        (k) => [k, ""],
      ),
    );

const stripAnsi = (str) => str.replace(/\x1b\[[0-9;]*m/g, "");

function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function parseOffsetMs(off) {
  const m = /^(\d+)([mhd])$/.exec(off);
  if (!m) return 24 * 3600 * 1000;
  const n = Number(m[1]);
  const unit = m[2];
  return unit === "m" ? n * 60_000 : unit === "h" ? n * 3_600_000 : n * 86_400_000;
}

async function runAzJson(azArgs) {
  const { stdout } = await execFileAsync("az", azArgs, {
    maxBuffer: 10 * 1024 * 1024,
    env: { ...process.env, AZURE_CORE_ONLY_SHOW_ERRORS: "true" },
  });
  return JSON.parse(stdout);
}

async function queryAppInsights(kql) {
  const data = await runAzJson([
    "monitor",
    "app-insights",
    "query",
    "--app",
    APP_INSIGHTS_APP,
    "-g",
    APP_INSIGHTS_RG,
    "--offset",
    offset,
    "--analytics-query",
    kql,
    "-o",
    "json",
  ]);
  const table = data?.tables?.[0];
  if (!table) return [];
  const cols = table.columns.map((col) => col.name);
  return table.rows.map((row) => Object.fromEntries(cols.map((col, idx) => [col, row[idx]])));
}

async function fetchBlobs() {
  return runAzJson([
    "storage",
    "blob",
    "list",
    "--account-name",
    STORAGE_ACCOUNT,
    "--container-name",
    STORAGE_CONTAINER,
    "--query",
    "[].{name:name, size:properties.contentLength, modified:properties.lastModified}",
    "-o",
    "json",
  ]);
}

async function fetchClerkUsers() {
  if (!CLERK_SECRET_KEY) {
    return { error: "Brak CLERK_SECRET_KEY w .env lub zmiennych środowiskowych" };
  }
  const res = await fetch("https://api.clerk.com/v1/users?limit=100&order_by=-created_at", {
    headers: {
      Authorization: `Bearer ${CLERK_SECRET_KEY}`,
      "User-Agent": "ktotowie-stats-cli/1.0",
    },
  });
  if (!res.ok) {
    return { error: `HTTP ${res.status} z Clerk API` };
  }
  const users = await res.json();
  return { users };
}

function drawBox(title, lines, accent = c.cyan) {
  const maxCols = process.stdout.columns || 84;
  const width = Math.min(Math.max(maxCols, 64), 84);
  const inner = width - 4;
  const titleText = ` ${title} `;
  const barLen = Math.max(0, width - 3 - stripAnsi(titleText).length);
  console.log(`${accent}╭─${c.bold}${titleText}${c.reset}${accent}${"─".repeat(barLen)}╮${c.reset}`);
  for (const rawLine of lines) {
    let line = rawLine;
    const visibleLen = stripAnsi(line).length;
    if (visibleLen > inner) {
      // Truncate plain text safely if a line ever exceeds inner width
      const plain = stripAnsi(line);
      line = plain.slice(0, Math.max(1, inner - 1)) + "…";
    }
    const pad = Math.max(0, inner - stripAnsi(line).length);
    console.log(`${accent}│${c.reset} ${line}${" ".repeat(pad)} ${accent}│${c.reset}`);
  }
  console.log(`${accent}╰${"─".repeat(width - 2)}╯${c.reset}`);
}

function kv(label, value, color = c.white) {
  return `${c.dim}${label}:${c.reset} ${c.bold}${color}${value}${c.reset}`;
}

async function main() {
  const now = new Date();
  const sinceMs = now.getTime() - parseOffsetMs(offset);
  const todayStr = now.toISOString().slice(0, 10);

  if (process.stdout.isTTY) {
    process.stdout.write(`${c.dim}Pobieram statystyki (${offset})...${c.reset}\r`);
  }

  const [pvRes, evRes, recentGamesRes, exRes, depRes, blobsRes, clerkRes] =
    await Promise.allSettled([
      queryAppInsights(
        "pageViews | summarize pv=count(), users=dcount(user_Id), join_users=dcountif(user_Id, url contains '/join'), tv_users=dcountif(user_Id, url contains '/tv'), sessions=dcount(session_Id)",
      ),
      queryAppInsights(
        "customEvents | summarize started=countif(name=='game_started'), completed=countif(name=='game_completed'), last_game=max(timestamp)",
      ),
      queryAppInsights(
        "customEvents | where name == 'game_started' | project timestamp, players=tostring(customDimensions.playerCount) | order by timestamp desc | take 5",
      ),
      queryAppInsights(
        "exceptions | summarize cnt=count(), last_seen=max(timestamp) by type | order by cnt desc | take 5",
      ),
      queryAppInsights(
        "dependencies | where success == false | summarize real_fails=countif(not(target contains 'client.protect.clerk.com')), clerk_noise=countif(target contains 'client.protect.clerk.com'), http530=countif(resultCode == '530')",
      ),
      fetchBlobs(),
      fetchClerkUsers(),
    ]);

  if (process.stdout.isTTY) {
    process.stdout.write(" ".repeat(45) + "\r");
  }

  // Header
  console.log("");
  drawBox(
    `KTO TO WIE — STATYSTYKI (${offset})`,
    [
      `${kv("Wygenerowano", formatDateTime(now.toISOString()), c.cyan)}   ${kv("Zasób", APP_INSIGHTS_APP, c.dim)}`,
    ],
    c.blue,
  );

  // 1. Ruch (App Insights)
  if (pvRes.status === "fulfilled" && pvRes.value[0]) {
    const pv = pvRes.value[0];
    drawBox(
      "Ruch (Application Insights)",
      [
        `${kv("Odsłony", pv.pv ?? 0, c.green)}   ${kv("Unikalni użytkownicy", pv.users ?? 0, c.green)}   ${kv("Sesje", pv.sessions ?? 0, c.cyan)}`,
        `${kv("Telefony (/join)", pv.join_users ?? 0, c.magenta)}   ${kv("Ekrany TV (/tv)", pv.tv_users ?? 0, c.yellow)}`,
      ],
      c.cyan,
    );
  } else {
    drawBox(
      "Ruch (Application Insights)",
      [`${c.red}Błąd pobierania pageViews: ${pvRes.reason?.message || "brak danych"}${c.reset}`],
      c.red,
    );
  }

  // 2. Gry i pokoje
  const gameLines = [];
  if (evRes.status === "fulfilled" && evRes.value[0]) {
    const ev = evRes.value[0];
    const rate = ev.started > 0 ? Math.round((ev.completed / ev.started) * 100) : 0;
    gameLines.push(
      `${kv("Rozpoczęte", ev.started ?? 0, c.green)}   ${kv("Ukończone", `${ev.completed ?? 0} (${rate}%)`, c.green)}   ${kv("Ostatnia gra", formatDateTime(ev.last_game), c.yellow)}`,
    );
  } else {
    gameLines.push(`${c.red}Błąd pobierania zdarzeń gier${c.reset}`);
  }

  if (blobsRes.status === "fulfilled") {
    const blobs = blobsRes.value;
    const allSessions = blobs.filter((b) => b.name.startsWith("sessions/"));
    const inWindow = allSessions.filter((b) => new Date(b.modified).getTime() >= sinceMs);
    const todaySessions = allSessions.filter((b) => b.name.startsWith(`sessions/${todayStr}/`));
    const activeInWindow = inWindow.filter((b) => b.size > 700).length;
    const activeToday = todaySessions.filter((b) => b.size > 700).length;
    const activeAll = allSessions.filter((b) => b.size > 700).length;

    gameLines.push(
      `${kv(`Pokoje (${offset})`, `${inWindow.length} (gry: ${activeInWindow})`, c.cyan)}   ${kv("Dzisiaj", `${todaySessions.length} (gry: ${activeToday})`, c.cyan)}   ${kv("Łącznie", `${allSessions.length} (${activeAll})`, c.dim)}`,
    );
  } else {
    gameLines.push(`${c.red}Błąd pobierania sesji z Blob Storage${c.reset}`);
  }

  if (recentGamesRes.status === "fulfilled" && recentGamesRes.value.length > 0) {
    const items = recentGamesRes.value.map(
      (g) => `${formatDateTime(g.timestamp).slice(5, 16)} (${g.players || "?"} os.)`,
    );
    gameLines.push(`${c.dim}Ostatnie starty:${c.reset} ${items.slice(0, 3).join(" • ")}`);
    if (items.length > 3) {
      gameLines.push(`                 ${items.slice(3).join(" • ")}`);
    }
  }

  drawBox("Gry i pokoje", gameLines, c.green);

  // 3. Konta (Clerk) i własne quizy (Blob)
  const userLines = [];
  if (clerkRes.status === "fulfilled" && !clerkRes.value.error) {
    const users = clerkRes.value.users;
    const newInWindow = users.filter((u) => u.created_at >= sinceMs);
    userLines.push(
      `${kv("Konta w Clerk", users.length, c.magenta)}   ${kv(`Nowe (${offset})`, `+${newInWindow.length}`, newInWindow.length > 0 ? c.green : c.dim)}`,
    );
    if (users.length > 0) {
      userLines.push(`${c.dim}Najnowsze konta:${c.reset}`);
      for (const u of users.slice(0, 3)) {
        const email = u.email_addresses?.[0]?.email_address || u.id;
        const dt = formatDateTime(new Date(u.created_at).toISOString()).slice(5, 16);
        userLines.push(`  ${c.dim}•${c.reset} ${email} ${c.dim}(${dt})${c.reset}`);
      }
    }
  } else {
    const errMsg = clerkRes.status === "fulfilled" ? clerkRes.value.error : clerkRes.reason?.message;
    userLines.push(`${c.yellow}Clerk: ${errMsg}${c.reset}`);
  }

  if (blobsRes.status === "fulfilled") {
    const decks = blobsRes.value.filter((b) => b.name.startsWith("decks/"));
    const newDecks = decks.filter((b) => new Date(b.modified).getTime() >= sinceMs).length;
    userLines.push(
      `${kv("Własne quizy (decks)", decks.length, c.magenta)}   ${kv(`Zmienione (${offset})`, newDecks, newDecks > 0 ? c.green : c.dim)}`,
    );
  }

  drawBox("Konta i własne quizy", userLines, c.magenta);

  // 4. Stabilność (Błędy)
  const healthLines = [];
  const exceptions = exRes.status === "fulfilled" ? exRes.value : null;
  const dep = depRes.status === "fulfilled" ? depRes.value[0] : null;

  const totalEx = exceptions ? exceptions.reduce((sum, r) => sum + Number(r.cnt || 0), 0) : "?";
  const serverEx = exceptions
    ? exceptions
        .filter((r) => !String(r.type).includes("postMessage") && !String(r.type).includes("Script error"))
        .reduce((sum, r) => sum + Number(r.cnt || 0), 0)
    : "?";

  const statusColor =
    serverEx === 0 && (dep?.http530 ?? 0) === 0 ? c.green : serverEx > 0 ? c.red : c.yellow;
  const statusLabel =
    serverEx === 0 && (dep?.http530 ?? 0) === 0 ? "OK" : serverEx > 0 ? "UWAGA" : "DROBNE BŁĘDY";

  healthLines.push(
    `${kv("Status", statusLabel, statusColor)}   ${kv("Wyjątki", `${totalEx} (serwerowe: ${serverEx})`, serverEx > 0 ? c.red : c.green)}   ${kv("Błędy HTTP 530", dep?.http530 ?? "?", (dep?.http530 ?? 0) > 0 ? c.yellow : c.green)}`,
  );

  if (dep) {
    healthLines.push(
      `${kv("Błędy dependencies (realne)", dep.real_fails ?? 0, dep.real_fails > 0 ? c.yellow : c.green)}   ${kv("Szum Clerk protect (pominięty)", dep.clerk_noise ?? 0, c.dim)}`,
    );
  }

  if (exceptions && exceptions.length > 0) {
    for (const ex of exceptions.slice(0, 3)) {
      const shortType = String(ex.type).length > 52 ? String(ex.type).slice(0, 49) + "..." : ex.type;
      healthLines.push(
        `  ${c.dim}•${c.reset} ${c.yellow}${ex.cnt}×${c.reset} ${shortType} ${c.dim}(${formatDateTime(ex.last_seen).slice(5, 16)})${c.reset}`,
      );
    }
  }

  drawBox("Stabilność i błędy", healthLines, statusColor);
  console.log("");
}

main().catch((err) => {
  console.error(`${c.red}Błąd wykonania skryptu:${c.reset}`, err.message || err);
  process.exit(1);
});
