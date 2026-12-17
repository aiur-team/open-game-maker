# makeopen.games: Namecheap DNS to Cloudflare

The domain stays registered at Namecheap; only its nameservers move. The records to carry over are in
[`makeopen.games.zone`](makeopen.games.zone) (exported 2026-12-17). Namecheap email forwarding works only while Namecheap
serves the DNS, so inbound mail moves to Cloudflare Email Routing at the switch. Outgoing sign-in mail (Resend: `send`,
`resend._domainkey`, `_dmarc`) needs nothing but the same records.

DNSSEC is off (no DS record at the `.games` registry), so there is nothing to disable before the switch.

## Email Routing rules

Recreate each Namecheap forward as a Cloudflare custom address. Fill this table from the Namecheap
**Domain List > makeopen.games > Redirect Email** page before the switch:

| Address at makeopen.games | Forwards to |
| ------------------------- | ----------- |
| `<alias>@makeopen.games`  | `<destination>` |
| catch-all (if Namecheap has `*`) | `<destination>` |

## A day ahead

1. Check the zone file still matches Namecheap: `ops/bin/ogm-dns-diff --server dns1.registrar-servers.com docs/ops/dns/makeopen.games.zone`
   must print `0 of N rrsets differ`. If a record was added since the export, add it to the zone file first.
2. Lower TTLs in Namecheap **Advanced DNS**: set every record to 5 min. Wait out the old TTLs (30 min for most records,
   the `.games` NS delegation itself is 1 h) before the switch.

## Import and check (nothing changes for visitors yet)

1. In Cloudflare, add the site `makeopen.games` on the Free plan; skip the record scan.
2. **DNS > Records > Import and Export**: import `makeopen.games.zone`. Leave **Proxy imported DNS records** off: every
   record must be DNS-only (grey cloud) so Netlify keeps serving the site and renewing its certificates.
3. Note the two nameservers Cloudflare assigns (`<name>.ns.cloudflare.com`). They already answer for the pending zone:
   `ops/bin/ogm-dns-diff --server <first>.ns.cloudflare.com docs/ops/dns/makeopen.games.zone`, then the second. Both
   must print `0 of N rrsets differ`. A proxied record shows up here as a CNAME or A difference; un-proxy it.
4. Under **Email > Email Routing > Destination addresses**, add each destination from the table and click the
   verification link each one receives.

## Switch the nameservers

1. Namecheap **Domain List > makeopen.games > Nameservers**: choose **Custom DNS** and enter the two Cloudflare
   nameservers. Write the time down.
2. Wait for Cloudflare to mark the zone **Active** (minutes to a few hours); `dig +short NS makeopen.games @v0n2.nic.games`
   shows the new pair as soon as the registry has it.
3. Right away, **Email > Email Routing > Get started**: let it delete the five `eforward` MX records and the Namecheap SPF
   TXT and add its own MX, SPF and DKIM records. Then add one custom address per table row (and the catch-all if any).
   Mail sent between the switch and this step may bounce or be delayed; senders retry temporary failures.

## After the switch

- Mail: from an outside account, send one message to each forwarded address; each must arrive at its destination.
- Sign-in: request a magic link at `<app-origin>/login` for a test account; it must arrive and sign in.
- Web: `https://makeopen.games` and `https://weaver.makeopen.games` load with a valid certificate (`curl -sSI` both, then
  a browser).
- Records: `ogm-dns-diff --server <first>.ns.cloudflare.com docs/ops/dns/makeopen.games.zone` now reports exactly two
  differences, the apex MX and the apex TXT (Namecheap forwarding replaced by Email Routing). Anything else is a missed
  record: fix it in Cloudflare.
- Then update `makeopen.games.zone` to the new MX and SPF so later checks report zero, and raise TTLs back to Auto.

## Rollback

If the site, sign-in mail or forwarding breaks and the fix is not obvious within the hour: in Namecheap set
**Nameservers** back to **Namecheap BasicDNS**. Its records and forwards were never deleted, so they serve again once
resolvers drop the Cloudflare answers (the lowered TTLs keep that short). Leave the Cloudflare zone in place to retry.
