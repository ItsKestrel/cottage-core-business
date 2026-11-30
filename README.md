# Cottage Food Business App

A small app you run on your own computer to manage your home baking business. Your data stays on your own machine.

## Quick start

1. Install [Docker](https://docs.docker.com/get-docker/) on the computer that will run the app (your "server").
2. Open a terminal in this folder (for example `cd path/to/cottage-food-business-app`), then run:

   ```
   docker compose up -d
   ```

3. On the server itself, open <http://localhost:3000> in a browser and follow the setup page.

To stop it, run `docker compose down`. Your data is kept. To start it again, run `docker compose up -d` in the same folder.

## Where your data lives

Everything is stored in a Docker volume named `cottage-data`, mounted at `/data` inside the app. Receipt photos live in the `receipts/` folder of that volume.

The app backs itself up every day at 3 am and keeps the last 14. In the app, open Settings, then Backup, to download a backup, make one now, or restore one.

Never run `docker compose down -v` on a real install. The `-v` deletes your data.

## Back up to a NAS

Backups kept only on the server are lost if the server dies. To also copy every backup to a NAS:

1. Mount the NAS share on the server, for example at `/mnt/nas/cottage-backups`.
2. Add the folder to your `.env` file (see `.env.example`):

   ```
   BACKUP_COPY_PATH=/mnt/nas/cottage-backups
   ```

3. Start the app with:

   ```
   docker compose -f docker-compose.yml -f docker-compose.backup.yml up -d
   ```

   If you use Caddy too, add `-f docker-compose.caddy.yml` to that command.

Settings, then Backup, shows whether the last copy reached the NAS.

## Restoring onto a new server

1. Install Docker and the app on the new server, as in "Quick start", and start it.
2. Mount the same NAS path, and start the app with the NAS command above. Your backups then show up in the list.
3. On the new server, open <http://localhost:3000>.
4. Choose "Restore from a backup", pick one (or upload a backup file), and confirm.
5. Sign in with your old account.

## Opening the app from other devices

`ORIGIN` must exactly match the address you type in the browser, for example `http://192.168.1.50:3000`. Create a file named `.env` next to `docker-compose.yml`:

```
ORIGIN=http://192.168.1.50:3000
```

Then run `docker compose up -d` again.

Over plain `http://` (not HTTPS) on a network address, sign-in cookies are refused unless you also add:

```
ALLOW_INSECURE_HTTP=true
```

Only do this on a trusted home network. Do not use it on the internet.

## HTTPS

Phones only keep selling without signal, and only scan barcodes, over an `https://` address. The app can set one up for you with your own web address.

### Recommended: your own address

1. Get a web address that points at your home. A free one from [DuckDNS](https://www.duckdns.org) works well (for example `yourbakery.duckdns.org`), or use a domain you bought. Point it at your home's public IP address. DuckDNS has a small updater that keeps it right if your IP changes.
2. In your router's settings, forward ports 80 and 443 to the server.
3. Finish the setup page first. On the server, run plain `docker compose up -d`, open <http://localhost:3000> and create the owner account. Then continue below. (The internet address never shows the setup page, so nobody else can take it over.)
4. Add these lines to your `.env` file (see `.env.example`):

   ```
   DOMAIN=yourbakery.duckdns.org
   ACME_EMAIL=you@example.com
   ```

   Do not also set `ORIGIN`; it is filled in for you.

5. Start the app with:

   ```
   docker compose -f docker-compose.yml -f docker-compose.caddy.yml up -d
   ```

   This needs Docker Compose 2.24 or newer.

6. Open `https://yourbakery.duckdns.org` (your own address). The padlock is set up and renewed for you. The first visit can take a few seconds.
7. Install it. On iPhone: Share, then Add to Home Screen. On Android: tap the Install app prompt.

The same address works at home and at a market.

### Keeping it safe on the internet

- The login page can be reached from anywhere. Use a long owner password, and give helpers their own accounts with PINs.
- Logins and PINs are rate-limited, so guessing is slow.
- By default, only ports 80 and 443 are open. The app's own port stays private.
- Keep the app and Caddy up to date: run `docker compose -f docker-compose.yml -f docker-compose.caddy.yml pull`, then the start command above again.
- If a phone is lost, sign it out in Settings, then Devices.

### Using other ports

Most people never need this. The defaults are 80 for http and 443 for https.

- To change them, set `APP_PORT` (the app without Caddy; also change the `ORIGIN=` line in `.env` to match, for example `http://localhost:3131`), `HTTP_PORT` and `HTTPS_PORT` in `.env`. They are listed in `.env.example` under "Optional: other ports".
- Let's Encrypt can only issue your certificate if outside port 80 or 443 reaches Caddy. Forwarding outside 443 to a different port on the server works. Opening only a custom outside port means getting the certificate some other way, which is up to you.
- Set `PUBLIC_PORT` whenever the address you open includes a port, for example `https://yourbakery.duckdns.org:3131`. Leave it blank otherwise.
- Caddy's automatic http to https redirect sends visitors to the standard https port. With a custom outside port, open the `https://` address with its port directly, or bookmark it.

A custom port means fewer bots knocking. It is not a security layer, so keep a long owner password either way.

### Can't forward ports?

A Cloudflare Tunnel can reach your server without opening any ports, but Cloudflare can see the traffic that passes through it. It is not set up for you here.

### At home only, no HTTPS

Use the plain `http://` address from the section above. This works for selling and the app itself, but offline selling and the camera will not work.

### Optional: Tailscale

Tailscale is another way to get an `https://` address, where only your own devices can reach the app. Helpers' phones need the Tailscale app too.

1. In the Tailscale admin console (login.tailscale.com), open the DNS page and turn on MagicDNS and HTTPS.
2. Under Settings, then Keys, make an auth key.
3. Add these lines to your `.env` file, using your own key and tailnet name (shown on the DNS page):

   ```
   TS_AUTHKEY=tskey-auth-xxxxxxxxxxxx
   TS_HOSTNAME=cottage
   ORIGIN=https://cottage.your-tailnet.ts.net
   ```

4. Start the app with:

   ```
   docker compose -f docker-compose.yml -f docker-compose.tailscale.yml up -d
   ```

5. On a phone with the Tailscale app, signed in to the same account, open `https://cottage.your-tailnet.ts.net`.

**Already run Tailscale on the server?** Run `tailscale serve --bg 3000`, set `ORIGIN` in `.env` to the `https://` name it prints, and start the app the usual way with `docker compose up -d`.

### Offline selling

Open Selling mode once while you are online. After that the phone keeps selling without signal, and sends the sales when it is back online. If a phone is lost before its sales were sent, those sales are lost with it. On iPhone, the installed app and Safari keep separate copies, so sell from the one you installed.

Settings, then Selling, shows whether a device is ready.

## Barcode scanning

Scan barcodes in Add expense with the camera, or type them in. The camera needs the app's https:// address (see HTTPS above); localhost also works. USB and Bluetooth scanners work too, since they type the code and press Enter.

Suggested names for unknown barcodes come from Open Food Facts. This is off by default: turn it on in Settings. When on, only the barcode is sent, and it is sent from the server, not from your phone.

## For developers

```
npm install
npm run dev
npm run test:unit
npm run test:e2e
```
