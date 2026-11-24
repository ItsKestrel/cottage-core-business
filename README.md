# Cottage Food Business App

A small app you run on your own computer to manage your home baking business. Your data stays on your own machine.

## Quick start

1. Install [Docker](https://docs.docker.com/get-docker/) on the computer that will run the app (your "server").
2. In this folder, run:

   ```
   docker compose up -d
   ```

3. On the server itself, open <http://localhost:3000> in a browser and follow the setup page.

To stop it, run `docker compose down`. Your data is kept.

## Where your data lives

Everything is stored in a Docker volume named `cottage-data`, mounted at `/data` inside the app. To copy it to a backup folder:

```
docker compose cp app:/data ./backup
```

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
