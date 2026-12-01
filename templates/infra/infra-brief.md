# Infra Project Brief — {{PROJECT_NAME}}

> The infra version of [`client-kickoff.md`](../onboarding/client-kickoff.md). Fill it **before** buying
> or flashing anything. Pair it with [`network-spec.yaml`](network-spec.yaml) (the facts) and
> [`infra-smoke-test.md`](../qa/infra-smoke-test.md) (the proof).
>
> Keep the filled copy in a **private** repo: it describes a real network.

## 1. Goal & definition of done

| Field | Answer |
|---|---|
| One-sentence goal | |
| Who uses it (people, devices) | |
| Done means (observable, testable) | e.g. "every device's ad domains resolve to 0.0.0.0, and the alarm app still connects" |
| Out of scope | |
| Owner / approver | |

## 2. Hardware & constraints

| Item | Model / spec | Limits that matter |
|---|---|---|
| Main device | | CPU arch, RAM, NIC, power |
| Network uplink (wired / Wi-Fi band) | | |
| Router | | Which DNS/DHCP settings it actually exposes |
| Devices you **cannot** change | | e.g. ISP box, managed alarm panel |
| Storage (SD card / SSD), backup media | | |

## 3. Design decisions

Record the choice **and the reason**. One line each.

| Decision | Choice | Why | Revisit when |
|---|---|---|---|
| Who runs DHCP | | | |
| Static IP or reservation | | | |
| Upstream DNS (ISP / DoH / recursive) | | | |
| Fallback when the box is down | | | |
| Remote access (Tailscale / WireGuard / none) | | | |
| Admin UI exposure | | | |

## 4. Risks & rollback

| Risk | Likelihood | Impact | Mitigation | Rollback step |
|---|---|---|---|---|
| Box dies, all DNS fails | | | | Set router DNS back to ISP/auto |
| Blocking breaks a critical device (alarm, banking, work VPN) | | | | Allowlist domain; or point that device at the router |
| SD card corruption | | | | Restore image / Teleporter backup |

**Rollback must take under 5 minutes and be written down here before cutover.**

## 5. Security baseline

- [ ] Default passwords changed; SSH keys only (`PasswordAuthentication no`)
- [ ] Host firewall on; only the ports in `network-spec.yaml` open, to the listed audiences
- [ ] Admin UI reachable only from tailnet/LAN admin hosts, never the internet
- [ ] Automatic security updates enabled
- [ ] No secrets in the repo; secrets live in the password manager / `.env` outside git
- [ ] Backups: config export scheduled and tested once by restoring

## 6. Phases & milestones

| Phase | Deliverable | Exit check |
|---|---|---|
| 0. Plan | Brief + spec filled, `validate-network.mjs` passes | Spec reviewed |
| 1. Build | Device flashed, hardened, service installed | Smoke tests §1–3 pass on the device alone |
| 2. Pilot | One client (your own PC) uses it for 48 h | No breakage in query log |
| 3. Cutover | Router points everyone at it | Smoke tests §4–6 pass |
| 4. Burn-in | 7 days with fallback in place | Zero critical-device outages; then remove fallback |
| 5. Document | README + portfolio write-up (sanitized) | Published |

## 7. Monitoring & ownership

| Field | Answer |
|---|---|
| Health check (what, how often, where alerts go) | |
| Update cadence | |
| Who fixes it when it breaks | |
