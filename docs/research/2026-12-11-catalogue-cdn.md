# Catalogue thumbnail delivery research

Prices checked 2026-12-11, USD, before taxes. The production catalogue and its
QA session are on the asset host; this workspace cannot count the real images,
measure signed-in traffic, or infer the cause of the reported failure. An
anonymous request to the production catalogue list returned 401 (27 bytes);
that is an access check, not a catalogue performance measurement. The public
style-families endpoint returned 200 and transferred 10,745 compressed bytes
in 0.41 s (0.33 s to first byte) in one request from this workspace. This is
not a phone journey or evidence that the signed-in catalogue loaded.

A local synthetic fixture with one result measured 3,688 bytes for the existing
list response and 477 bytes for its tile projection. A flat-color 1,200 × 800
fixture PNG was 20,893 bytes and its 256 × 171 marked WebP was 408 bytes
(294 bytes with lossless pixel-art encoding). These are
functional examples, not representative production sizes, latency or savings.

## Measure on the asset host

Deploy the marker-aware commit service before the API. The API checks its
authenticated loopback capability before serving a generated tile; otherwise
it uses the existing authorized preview. All generated tiles are marked because
different cards can share source bytes, even when their rights differ. Free
assets remain available through the normal vendoring path. If rolling the commit service back
to a version without marker support, stop publication and public-repository
pushes until a marker-aware guard is restored. The embedded marker detects
unchanged copies, not images that have been re-encoded or had metadata removed;
a PR check also runs after the branch is pushed. Keep paid previews out of
public repositories.

After building the API, run
`node services/api/dist/catalog/warm-thumbnails.js <assets-root>`
on the asset host. The final line reports assets processed, distinct WebP
thumbnails and their total bytes; virtual atlas rows are excluded and are
generated when viewed. It also reports total cache files, logical bytes and
allocated disk bytes, including stale derivatives and pointers. Record the
output and separately count the atlas rows that are actually viewed. This
command writes private derived files under the asset root, can take substantial
time and disk space, and should run under the host's heavy-work gate. It is safe
to rerun: unchanged sources reuse their derivatives. A 1 GiB free-space
reserve stops prewarming; monitor disk space before and during the run. Bad or
unavailable inputs are counted as failures; investigate them.

On production, sign in as the QA user on a 390 × 844 viewport. Record a HAR
from opening the in-game catalogue until it completes or times out. Report the
request count, transferred bytes, largest responses, list payload bytes, time
to first card, completion, and any original PNG sheets, GLBs or WAVs fetched for
tiles. Repeat after deployment using the same game, filters, network profile,
and cold-cache conditions. Inspect the API and gateway errors if it still
fails. Capture a phone-portrait screenshot of the loaded screen. The anonymous
check above cannot establish a before/after improvement or a root cause.

## Cost comparison

The following is an **illustrative scenario**, not our measured volume: 100,000
distinct thumbnails averaging 20 kB (2 GB stored), 1 million thumbnail
responses per month (20 GB delivered), 100,000 origin cache misses, and an
initial upload of 100,000 objects. It assumes one storage region, mostly North
American delivery, no other account usage, and excludes taxes, authentication
compute and operations beyond those stated. Real usage, cache hit rate, and
rights must be measured before approval.

| Option | Approximate cost for the scenario | Setup and invalidation | Privacy |
| --- | --- | --- | --- |
| Cloudflare proxy in front of the asset host | $0/month on the free plan before any paid authentication service | Lowest setup; the home connection remains origin. Content-hashed URLs avoid purging on an update. | The current `private` responses are not cached at Cloudflare by default. Do not override them with a cache-everything rule: that could serve paid previews without login. [Cache behavior](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/). |
| Cloudflare R2 + an authenticated Worker | $0/month for R2 at this scenario's 2 GB, 100k writes and 100k reads, within the included allowances. Worker Free is limited to 100k requests/day and 10 ms CPU/request; Paid starts at $5/month. Authentication implementation may add cost. | Upload derived WebPs to a private bucket; validate the app session before each edge response, then use content hashes as object keys. A changed image gets a new key; delete old objects separately. [R2 pricing](https://developers.cloudflare.com/r2/pricing/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/). | Keep the bucket private and disable public listing and anonymous reads. Authorize before any shared-cache hit, including after revocation. A hash alone is not authorization. |
| Cloudflare Images, hosted images | About $15/month: $5 for 100k stored plus $10 for 1m billable deliveries. Requests not meeting its billing criteria cost less. | Managed resizing and variants; delete or replace images when rights change. Remote-image transformations have a separate 5,000/month free allowance, then $0.50/1,000 unique transformations. [Images pricing](https://developers.cloudflare.com/images/pricing/). | Require private image delivery and validate the authorization flow; never expose an unprotected image or public source bucket. |
| S3 + CloudFront | About $0.04/month in S3 GETs plus $0.50 one-time for the initial 100k PUTs, assuming US East rates, 100k origin misses and a qualifying CloudFront Free flat-rate plan. Its 5 GB S3 storage credit covers 2 GB and its allowance includes 1m requests and 100 GB transfer. Other services, writes and edge authentication may cost extra. | Private S3 bucket with CloudFront origin access. Hash keys avoid invalidations for updates; revoke/delete old objects when rights change. [CloudFront plan](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html), [S3 request pricing](https://aws.amazon.com/s3/pricing/). | Disable public bucket listing and reads, and authorize each request before cache delivery. Verify revocation and signed access cannot expose paid previews. |
| Bunny Storage + CDN | About $1–$2/month allowing for the advertised $1 monthly minimum on each product; raw usage is about $0.02 storage plus $0.20 North American CDN transfer. Confirm how minima apply to the chosen account. | Upload to a private storage zone and configure CDN delivery and token validation. Change content-addressed keys on update; purge or remove on rights revocation. [Storage pricing](https://bunny.net/pricing/storage/), [CDN pricing](https://bunny.net/pricing/). | Enforce authentication at the edge before cached delivery; disable anonymous storage access and listing. Verify token scope and revocation behavior. |

R2 Standard storage is $0.015/GB-month on 2026-12-11 and increases to
$0.0185/GB-month for new subscriptions from 2027-01-01; the 10 GB free
allowance, 1m Class A operations, 10m Class B operations and free egress remain
subject to the provider's terms. CloudFront's free plan is an allowance, not a
guarantee of unlimited performance above it. Both providers' free allowances
are shared with other usage.

## Recommendation

Keep the no-spend local thumbnail cache for now and measure the signed-in
journey. If the home uplink remains the bottleneck, evaluate private R2 with an
authenticated Worker first: at the illustrative volume R2 is $0/month and the
Worker is $0 on its free tier or starts at $5/month paid, excluding any other
account usage. Do not enable a public bucket or a shared cache until a design
proves every hit is authorized and rights changes revoke access. The CDN choice
and spending remain Kevin's decision; this research does not create an account,
key, bucket, rule or subscription.
