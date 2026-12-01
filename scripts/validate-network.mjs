#!/usr/bin/env node
// ============================================================================
// validate-network.mjs — zero-deps validator for templates/infra/network-spec.yaml
// ----------------------------------------------------------------------------
// Usage:
//   node scripts/validate-network.mjs [path-to-network-spec.yaml]
//
// Default path: templates/infra/network-spec.yaml
// Exit codes: 0 = pass (warnings allowed), 1 = one or more errors
//
// What this catches (each rule maps to a real way home-lab DNS projects break):
//   1. Missing/invalid network fields (subnet, gateway)  -> nothing routes
//   2. Duplicate host id / hostname / static IP           -> two boxes fight over an address
//   3. Static IP outside the subnet, or inside the DHCP range -> random outages when DHCP reuses it
//   4. dns_servers pointing at a host that doesn't exist / has no static IP / isn't role dns
//   5. dhcp_server pointing at a host that doesn't exist
//   6. Two services on one host sharing port+proto
//   7. Unknown expose value; DNS exposed to the internet (open resolver = DDoS amplifier)
//   8. Anything that looks like a secret committed to the spec
//   9. Warnings: DNS on Wi-Fi, single DNS server, fallback DNS that bypasses blocking,
//      internet-exposed services, non-HTTPS blocklists
// ============================================================================

import { readFileSync, existsSync } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const specPath = resolve(
  process.argv[2] || join(__dirname, "..", "templates", "infra", "network-spec.yaml")
);

const errors = [];
const warnings = [];
const err = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);

// ---------- minimal YAML parser (copied from validate-catalog.mjs so each script stays a single drop-in file) ----
// Supports: nested mappings via indentation, sequences (`- `), scalars,
// quoted strings, folded `>` block scalars, inline flow lists `[a, b]`,
// `#` comments, blank lines.
//
// Deliberately tiny — if you need more, swap in `js-yaml` later.
function parseYAML(src) {
  const lines = src.split(/\r?\n/);
  let i = 0;

  function curLine() {
    while (i < lines.length) {
      const raw = lines[i];
      const stripped = raw.replace(/(^|\s)#.*$/, "").trimEnd();
      if (stripped.trim() === "") { i++; continue; }
      return { raw, stripped, indent: raw.match(/^ */)[0].length };
    }
    return null;
  }

  function parseScalar(s) {
    s = s.trim();
    if (s === "" || s === "~" || s === "null") return null;
    if (s === "true") return true;
    if (s === "false") return false;
    if (/^-?\d+$/.test(s)) return parseInt(s, 10);
    if (/^-?\d+\.\d+$/.test(s)) return parseFloat(s);
    if (/^".*"$/.test(s)) return s.slice(1, -1);
    if (/^'.*'$/.test(s)) return s.slice(1, -1);
    if (/^\[.*\]$/.test(s)) {
      const inner = s.slice(1, -1).trim();
      if (!inner) return [];
      return inner.split(",").map(x => parseScalar(x));
    }
    return s;
  }

  function parseFolded(baseIndent) {
    // `>` block: read continuation lines indented deeper than baseIndent,
    // join with spaces. NOTE: the caller has already advanced `i` past the
    // line containing `>` (the mapping/sequence machinery does `i++` before
    // calling parseValue), so we do NOT advance here — we read from `i`.
    const parts = [];
    while (i < lines.length) {
      const raw = lines[i];
      if (raw.trim() === "") { i++; continue; }
      const ind = raw.match(/^ */)[0].length;
      if (ind <= baseIndent) break;
      parts.push(raw.trim());
      i++;
    }
    return parts.join(" ");
  }

  function parseBlock(parentIndent) {
    // Returns either an object (mapping) or array (sequence) or scalar.
    const first = curLine();
    if (!first) return null;
    if (first.indent <= parentIndent) return null;

    const myIndent = first.indent;
    const isSeq = first.stripped.trimStart().startsWith("- ");

    if (isSeq) {
      const out = [];
      while (true) {
        const cur = curLine();
        if (!cur || cur.indent !== myIndent) break;
        const trimmed = cur.stripped.trimStart();
        if (!trimmed.startsWith("- ")) break;
        const rest = trimmed.slice(2);
        // Sequence item could be:
        //   - scalar
        //   - key: value   (mapping starts on same line)
        //   - (mapping continues on next lines)
        if (/^[A-Za-z_][\w-]*\s*:/.test(rest)) {
          // mapping; reconstruct: pretend this line is a mapping at indent+2
          // by replacing the "- " with two spaces and re-parsing as a mapping.
          // Simpler: parse the inline `key: value` then continue with deeper lines.
          const obj = {};
          const m = rest.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
          if (m) {
            const k = m[1], v = m[2];
            i++;
            obj[k] = parseValue(v, myIndent + 2);
          }
          // continuation lines at indent myIndent+2
          while (true) {
            const c2 = curLine();
            if (!c2 || c2.indent !== myIndent + 2) break;
            if (c2.stripped.trimStart().startsWith("- ")) break;
            const m2 = c2.stripped.trimStart().match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
            if (!m2) break;
            const k2 = m2[1], v2 = m2[2];
            i++;
            obj[k2] = parseValue(v2, myIndent + 2);
          }
          out.push(obj);
        } else {
          i++;
          out.push(parseScalar(rest));
        }
      }
      return out;
    }

    // mapping
    const obj = {};
    while (true) {
      const cur = curLine();
      if (!cur || cur.indent !== myIndent) break;
      if (cur.stripped.trimStart().startsWith("- ")) break;
      const m = cur.stripped.trimStart().match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
      if (!m) { i++; continue; }
      const k = m[1], v = m[2];
      i++;
      obj[k] = parseValue(v, myIndent);
    }
    return obj;
  }

  function parseValue(inlineVal, parentIndent) {
    if (inlineVal === ">") return parseFolded(parentIndent);
    if (inlineVal === "|") return parseFolded(parentIndent); // treat literal same-ish
    if (inlineVal !== "") return parseScalar(inlineVal);
    // value continues on next deeper-indented lines
    return parseBlock(parentIndent);
  }

  return parseBlock(-1);
}

// ---------- load spec ----------
if (!existsSync(specPath)) {
  console.error(`✗ Spec file not found: ${specPath}`);
  process.exit(1);
}
let spec;
try {
  spec = parseYAML(readFileSync(specPath, "utf8"));
} catch (e) {
  console.error(`✗ Failed to parse YAML: ${e.message}`);
  process.exit(1);
}

const net = spec?.network || {};
const hosts = Array.isArray(spec?.hosts) ? spec.hosts : [];
const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

// ---------- IPv4 helpers ----------
function ipToInt(ip) {
  if (typeof ip !== "string") return null;
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}
function parseCIDR(cidr) {
  const m = typeof cidr === "string" && cidr.match(/^(.+)\/(\d{1,2})$/);
  if (!m) return null;
  const base = ipToInt(m[1]);
  const bits = Number(m[2]);
  if (base == null || bits < 8 || bits > 30) return null;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  const network = (base & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  if (network !== base) return null; // host bits set, e.g. 192.168.50.5/24
  return { network, broadcast, contains: (n) => n > network && n < broadcast };
}

// ---------- 1. network ----------
const subnet = parseCIDR(net.subnet);
if (!subnet) err(`network.subnet "${net.subnet}" is missing or not a valid network CIDR (e.g. 192.168.50.0/24)`);
const gw = ipToInt(net.gateway);
if (gw == null) err(`network.gateway "${net.gateway}" is missing or not an IPv4 address`);
else if (subnet && !subnet.contains(gw)) err(`network.gateway ${net.gateway} is outside ${net.subnet}`);

let dhcpLo = null, dhcpHi = null;
if (net.dhcp_range != null) {
  const [a, b] = String(net.dhcp_range).split("-").map((s) => ipToInt(s.trim()));
  if (a == null || b == null || a > b) err(`network.dhcp_range "${net.dhcp_range}" must look like 192.168.50.100-192.168.50.199`);
  else {
    dhcpLo = a; dhcpHi = b;
    if (subnet && (!subnet.contains(a) || !subnet.contains(b))) err(`network.dhcp_range ${net.dhcp_range} is not inside ${net.subnet}`);
  }
}

// ---------- 2-3. hosts ----------
const byId = new Map();
const seenHostname = new Map();
const seenIp = new Map();
if (!hosts.length) err("hosts: list is empty");
for (const [idx, h] of hosts.entries()) {
  const label = h?.id || `hosts[${idx}]`;
  for (const f of ["id", "role", "ip"]) if (h?.[f] == null || h[f] === "") err(`${label}: missing required field "${f}"`);
  if (h?.id) {
    if (byId.has(h.id)) err(`duplicate host id "${h.id}"`);
    byId.set(h.id, h);
  }
  if (h?.hostname) {
    const k = String(h.hostname).toLowerCase();
    if (seenHostname.has(k)) err(`${label}: hostname "${h.hostname}" already used by ${seenHostname.get(k)}`);
    else seenHostname.set(k, label);
  }
  if (h?.ip != null && h.ip !== "dhcp") {
    const n = ipToInt(h.ip);
    if (n == null) err(`${label}: ip "${h.ip}" is not an IPv4 address or "dhcp"`);
    else {
      if (seenIp.has(n)) err(`${label}: ip ${h.ip} already used by ${seenIp.get(n)}`);
      else seenIp.set(n, label);
      if (subnet && !subnet.contains(n)) err(`${label}: ip ${h.ip} is outside ${net.subnet}`);
      if (dhcpLo != null && n >= dhcpLo && n <= dhcpHi)
        err(`${label}: static ip ${h.ip} is inside dhcp_range ${net.dhcp_range}; DHCP may hand it to another device`);
    }
  }
}

// ---------- 4. DNS servers ----------
const dnsIds = asList(net.dns_servers);
if (!dnsIds.length) warn("network.dns_servers is empty: clients will use whatever the router hands out");
for (const id of dnsIds) {
  const h = byId.get(id);
  if (!h) { err(`network.dns_servers references unknown host "${id}"`); continue; }
  if (h.ip === "dhcp") err(`${id}: is a DNS server but has ip "dhcp"; give it a static IP or a reservation`);
  if (h.role !== "dns") warn(`${id}: listed in dns_servers but role is "${h.role}", not "dns"`);
  if (String(h.connection || "").startsWith("wifi")) warn(`${id}: DNS server on Wi-Fi; a dropped link takes the whole network's DNS with it. Prefer wired`);
}
if (dnsIds.length === 1)
  warn(`only one DNS server (${dnsIds[0]}): when it's down, name lookups fail for every device. Plan a fallback or a second node`);
if (net.dns_fallback) {
  if (ipToInt(net.dns_fallback) == null) err(`network.dns_fallback "${net.dns_fallback}" is not an IPv4 address`);
  else warn(`dns_fallback ${net.dns_fallback} is set: clients may query it directly and skip blocking. Fine for a burn-in period`);
}

// ---------- 5. DHCP server ----------
if (net.dhcp_server && !byId.has(net.dhcp_server))
  err(`network.dhcp_server references unknown host "${net.dhcp_server}"`);

// ---------- 6-7. services ----------
const EXPOSE = new Set(["lan", "tailnet", "internet"]);
for (const h of hosts) {
  const seen = new Map();
  for (const s of asList(h?.services)) {
    const sl = `${h.id}/${s?.name || "?"}`;
    const port = s?.port, proto = String(s?.proto || "tcp").toLowerCase();
    if (!Number.isInteger(port) || port < 1 || port > 65535) err(`${sl}: port "${port}" is not 1-65535`);
    if (!["tcp", "udp"].includes(proto)) err(`${sl}: proto "${s?.proto}" must be tcp or udp`);
    const key = `${port}/${proto}`;
    if (seen.has(key)) err(`${sl}: ${key} already used by ${seen.get(key)} on the same host`);
    else seen.set(key, s?.name);
    const exp = asList(s?.expose);
    if (!exp.length) warn(`${sl}: no expose list; say where it should be reachable (lan, tailnet, internet)`);
    for (const e of exp) if (!EXPOSE.has(e)) err(`${sl}: unknown expose value "${e}" (use lan, tailnet, internet)`);
    if (exp.includes("internet")) {
      if (port === 53) err(`${sl}: DNS exposed to the internet makes an open resolver (used in DDoS amplification)`);
      else warn(`${sl}: exposed to the internet; justify it in the brief and prefer tailnet`);
    }
    if (h.tailscale !== true && exp.includes("tailnet")) err(`${sl}: expose includes tailnet but host ${h.id} has tailscale: false/unset`);
  }
}

// ---------- 8. secrets ----------
const SECRET_KEY = /(pass(word)?|secret|token|api_?key|psk|private_?key|auth)/i;
const SECRET_VAL = /(^[A-Za-z0-9+/]{32,}={0,2}$)|(^tskey-)|(-----BEGIN)/;
(function walk(node, path) {
  if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${path}[${i}]`));
  else if (node && typeof node === "object")
    for (const [k, v] of Object.entries(node)) {
      if (SECRET_KEY.test(k) && v != null && v !== "") err(`${path}.${k}: looks like a secret; keep secrets out of the spec`);
      walk(v, `${path}.${k}`);
    }
  else if (typeof node === "string" && SECRET_VAL.test(node)) err(`${path}: value looks like a key or token; keep secrets out of the spec`);
})(spec, "spec");

// ---------- 9. lists ----------
for (const u of asList(spec?.blocklists))
  if (typeof u !== "string") err(`blocklists: an entry did not parse as a URL; wrap URLs in double quotes`);
  else if (!/^https:\/\//.test(u)) warn(`blocklist "${u}" is not https; it can be tampered with in transit`);
for (const d of asList(spec?.allowlist))
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(d))) err(`allowlist entry "${d}" is not a plain domain`);

// ---------- report ----------
console.log(`Spec: ${specPath}`);
console.log(`Network: ${net.name || "(unnamed)"} ${net.subnet || ""}   Hosts: ${hosts.length}   DNS servers: ${dnsIds.length}`);
console.log("");
if (warnings.length) {
  console.log(`⚠  ${warnings.length} warning(s):`);
  for (const w of warnings) console.log(`   - ${w}`);
  console.log("");
}
if (errors.length) {
  console.log(`✗  ${errors.length} error(s):`);
  for (const e of errors) console.log(`   - ${e}`);
  console.log("");
  console.log("FAIL");
  process.exit(1);
} else {
  console.log("✓  All network rules pass.");
  process.exit(0);
}
