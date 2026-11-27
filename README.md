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

Everything is stored in a Docker volume named `cottage-data`, mounted at `/data` inside the app. The database is in WAL mode, so stop the app before copying it to get a consistent backup. In this folder, run:

```
docker compose stop
docker compose cp app:/data ./backup
docker compose start
```

Receipt photos live in the `receipts/` folder of that volume and are part of backups.

Never run `docker compose down -v` on a real install. The `-v` deletes your data.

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

## HTTPS with Tailscale

Phones only keep selling without signal, and only scan barcodes, over an `https://` address. Tailscale gives the app one for free, and only your own devices can reach it.

1. In the Tailscale admin console (login.tailscale.com), open the DNS page and turn on MagicDNS and HTTPS.
2. Under Settings, then Keys, make an auth key.
3. Add these lines to your `.env` file (see `.env.example`), using your own key and your own tailnet name, which is shown on the DNS page:

   ```
   TS_AUTHKEY=tskey-auth-xxxxxxxxxxxx
   TS_HOSTNAME=cottage
   ORIGIN=https://cottage.your-tailnet.ts.net
   ```

4. Start the app with:

   ```
   docker compose -f docker-compose.yml -f docker-compose.tailscale.yml up -d
   ```

   This needs Docker Compose 2.24 or newer.

5. On a phone that has the Tailscale app and is signed in to the same account, open `https://cottage.your-tailnet.ts.net`.
6. Install it. On iPhone: Share, then Add to Home Screen. On Android: tap the Install app prompt.

**Already run Tailscale on the server?** Skip the extra container. Run `tailscale serve --bg 3000` on the server, set `ORIGIN` in `.env` to the same `https://` name it prints, and start the app the usual way with `docker compose up -d`.

**Helpers' phones** need the Tailscale app too, signed in to your account or with the tailnet shared to them.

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
