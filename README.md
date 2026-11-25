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

Coming in stage 7.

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
