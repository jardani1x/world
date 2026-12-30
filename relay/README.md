# Live flights relay

The free feeds of aircraft positions do not answer web pages directly, so live flights need this one small file running
somewhere: it asks the feeds and passes the answer on to the site. Nothing to install besides Node 18 or newer, or Docker.

The published site, <https://jardani1x.github.io/world/>, already has one, so visitors need none of this. It is for running
your own: for a copy of the site, or to stop depending on that one.

## 1. Run it

On any computer that stays on (a Raspberry Pi is plenty). Pick one:

```sh
# with Node
node relay/flights.mjs

# with Docker, from the folder that holds flights.mjs
docker run -d --name flights --restart unless-stopped -p 127.0.0.1:8788:8788 -e HOST=0.0.0.0 \
  -v "$PWD/flights.mjs:/flights.mjs:ro" node:22-alpine node /flights.mjs
```

Check it: <http://127.0.0.1:8788> on that computer shows a line that starts with `{"v":1,"relay":"World 3D live flights"`.

## 2. Give it an https address

The site is served over https, so a browser only lets it talk to an https address. Two free ways:

```sh
tailscale funnel --bg 8788                          # a fixed address, which it prints: https://<computer>.<tailnet>.ts.net
cloudflared tunnel --url http://localhost:8788      # a quick try-out: a new address every time it starts
```

Both make the relay reachable from the internet. That is all they open: it only answers questions about aircraft, only
for the sites in `ORIGINS`, and at most 60 a minute from one visitor.

## 3. Tell the site

Open the map, tap the plane button, then the sliders button, paste the address, tap **Connect**. It is kept in that
browser only. Empty the box and tap **Connect** to go back to the site's own relay.

To use it for everyone who opens the site, put the address in `FLIGHTS.relay` in
[`src/config.js`](../src/config.js) and push. Read the feeds' terms below first.

## Settings

Environment variables, all optional.

| Name | What it does |
| --- | --- |
| `PORT`, `HOST` | where it listens: `8788` on `127.0.0.1` |
| `ORIGINS` | sites that may use it, separated by commas. Default `https://jardani1x.github.io`; pages on localhost always may |
| `FLYITALYADSB_KEY` | a free key from [FlyItalyADSB](https://flyitalyadsb.com/data/api/). When set, that feed is asked first |
| `ADSBLOL_KEY` | a [key from adsb.lol](https://www.adsb.lol/mmb), for more than its 500 questions a day |

## The feeds

Asked in this order; when one refuses or is down, the next one answers and the first is left alone for a while.

| Feed | Limits | Terms, as read in December 2026 |
| --- | --- | --- |
| [FlyItalyADSB](https://flyitalyadsb.com) | 30 a minute, needs the free key | CC BY-SA 4.0, credit required |
| [adsb.fi](https://github.com/adsbfi/opendata) | 1 a second | personal, non-commercial use, with a link to adsb.fi |
| [adsb.lol](https://www.adsb.lol/docs/open-data/api/) | 500 a day without a key | ODbL 1.0 |

The panel in the app credits whichever feed answered. One open map asks about ten times a minute; two people looking at
the same area share one question, because answers are kept for 5 seconds (14 for a wide view).

## In the cloud instead

It also runs on Deno, so it works as a Supabase function: save the file as `supabase/functions/flights/index.ts`, then

```sh
supabase functions deploy flights --no-verify-jwt
supabase secrets set FLYITALYADSB_KEY=your-key
```

The address is `https://<project>.supabase.co/functions/v1/flights`. It answered with real aircraft from adsb.fi without
any key on 30 December 2026. Set the key anyway: the other two feeds count questions per internet address, a cloud
address is shared with many others, and either feed may turn it away one day.

Supabase pauses free projects that use their database too little for a week, and the relay never uses it. When live
flights stop, open the project in the Supabase dashboard and resume it.

Cloudflare Workers do not work with adsb.fi, which blocks them.

## If the panel says something is wrong

| It says | Look at |
| --- | --- |
| Nothing answered there | is it running, and does the https address open in a browser? |
| The relay refused this site | add the site to `ORIGINS`, without a slash at the end |
| The flight feeds are not answering the relay | open the relay's address: it lists each feed and what it last said |
