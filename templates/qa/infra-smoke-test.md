# Infra Smoke Test — DNS / Network Appliance

> Run at each phase exit in [`infra-brief.md`](../infra/infra-brief.md). Record results; a phase
> isn't done until its sections pass. Replace `<DNS_IP>` with the device's address from
> `network-spec.yaml`. Commands assume Linux/macOS with `dig`.

## 0. Spec
- [ ] `node scripts/validate-network.mjs <spec>` exits 0, warnings read and accepted

## 1. Service up (on the device)
- [ ] Service survives a reboot: `sudo reboot`, then it answers within 2 minutes
- [ ] `dig @<DNS_IP> example.com +short` returns an address
- [ ] `dig @<DNS_IP> example.com +tcp +short` returns an address (TCP 53 works)
- [ ] A known ad domain is blocked: `dig @<DNS_IP> doubleclick.net +short` returns `0.0.0.0` (or nothing)
- [ ] An allowlisted domain resolves normally

## 2. Exposure matches the spec
- [ ] From LAN: only the ports listed with `expose: lan` answer (`nmap -Pn -p- <DNS_IP>` from another LAN host)
- [ ] From tailnet: the `expose: tailnet` ports answer (admin UI, SSH)
- [ ] From the internet (a VPS / phone on cellular, Tailscale off): nothing answers on the public IP
- [ ] SSH with a password is refused: `ssh -o PubkeyAuthentication=no <user>@<DNS_IP>` fails

## 3. Performance (low-power hardware)
- [ ] Cached lookup under 5 ms on LAN: run `dig @<DNS_IP> example.com` twice, read "Query time"
- [ ] Uncached lookup under 150 ms
- [ ] RAM free above 15% and load under 1.0 after 24 h (`free -m`, `uptime`)

## 4. Clients after cutover
- [ ] A Wi-Fi client gets `<DNS_IP>` as DNS (check its network details) and ads are blocked
- [ ] Wired PC: same
- [ ] Phone over Tailscale on cellular: ads blocked (Tailscale DNS uses the device)
- [ ] Each **critical device** in the brief still reports online in its own app (alarm, cameras, TV)

## 5. Failure & rollback
- [ ] Unplug the device: note what happens (fallback works / lookups fail) and how long until clients recover
- [ ] Rollback from the brief performed once, timed under 5 minutes, then reverted
- [ ] Config backup restored onto a spare card or VM at least once

## 6. Sign-off
| Phase | Date | Result | Notes |
|---|---|---|---|
| | | | |
