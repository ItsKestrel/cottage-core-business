# Cottage Core Business

Cottage Core Business is an app for running a home baking business: recipes and what they cost to make, inventory and shopping, custom orders, a selling screen for markets that keeps working without signal, expenses with receipt photos, and reports of income, expenses and profit.

You run it on your own computer, so your data stays with you. You open it in a browser, and phones and tablets can install it like an app. It's free and open source.

## Contents

- [What you need](#what-you-need)
- [Install Docker](#install-docker)
- [Download the app](#download-the-app)
- [First run](#first-run)
- [HTTPS with your own address](#https-with-your-own-address)
- [Helpers and phones](#helpers-and-phones)
- [Updating](#updating)
- [Backups](#backups)
- [Troubleshooting](#troubleshooting)
- [Stopping and uninstalling](#stopping-and-uninstalling)
- [License and contributing](#license-and-contributing)
- [For developers](#for-developers)

## What you need

- **A computer that stays on.** This is your "server". Phones and tablets reach the app through it, so it must be on whenever you use the app. Any of these works:
  - an old laptop or desktop;
  - a mini PC;
  - a Raspberry Pi 4 or 5 running a 64-bit operating system;
  - a NAS that can run Docker.

  On Windows and Mac, Docker Desktop must stay running, and the computer must not go to sleep. Check its power settings.

- **For use away from home** (at a market, say): a web address and access to your home router's settings. The [HTTPS section](#https-with-your-own-address) explains both. You can skip this at first and use the app at home only.

## Install Docker

Docker runs the app in a sealed box, so you don't install anything else.

- **Windows:** install [Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/). Start it once and let it finish setting up. In its settings, turn on "Start Docker Desktop when you sign in".
- **Mac:** install [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/). Pick the Apple chip or Intel version to match your Mac. Start it once, and turn on "Start Docker Desktop when you sign in".
- **Linux, including Raspberry Pi:** install [Docker Engine](https://docs.docker.com/engine/install/) for your system. It includes the `docker compose` command. To run `docker` without `sudo`, follow [these steps](https://docs.docker.com/engine/install/linux-postinstall/).

To check it worked, open a terminal and run:

```
docker compose version
```

It should print a version number of 2.24 or newer.

**Opening a terminal:** on Windows, open the folder in File Explorer, right-click an empty space, and choose "Open in Terminal". On Mac, open the Terminal app, type `cd ` (with a space), drag the folder onto the window, and press Return. On Linux, use your terminal and `cd` into the folder.

## Download the app

1. Open the [latest release](https://github.com/itskestrel/cottage-core-business/releases/latest).
2. Under "Assets", download the file named `cottage-core-business-v….zip`.
3. Unzip it somewhere you'll keep it, such as your Documents folder. You get a folder named `cottage-core-business`. On Windows, "Extract All" puts it inside another folder named after the zip: use the inner `cottage-core-business` folder, the one that holds `docker-compose.yml`.

**Don't rename that folder later.** Docker names your data after the folder. If the name changes, the app starts empty: your data is still there, but the app can't find it.

## First run

1. Open a terminal in the `cottage-core-business` folder.
2. Run:

   ```
   docker compose up -d
   ```

   The first time, this downloads the app, which takes a minute or two.

3. On the server itself, open <http://localhost:3000> in a browser.
4. Fill in the setup page: your business name, your own account (name, username, password and a PIN), your currency and your time zone. Your account has access to everything.

The app now starts by itself whenever the computer (and Docker) starts.

### Making your settings file (.env)

Some settings live in a file named `.env` in the `cottage-core-business` folder. Its name starts with a dot, so Mac and Windows hide it or refuse to name it that way, and on Windows it easily ends up as `.env.txt`, which the app never reads. Make and open it from the terminal instead, in the `cottage-core-business` folder:

- **Windows:**

  ```
  copy .env.example .env
  notepad .env
  ```

- **Mac:**

  ```
  cp .env.example .env
  open -e .env
  ```

- **Linux:**

  ```
  cp .env.example .env
  nano .env
  ```

If you already have a `.env`, skip the first command and just open it. Save the file when you're done, then run your start command again.

### Opening it from other devices at home

To open the app from a phone or tablet on your home Wi-Fi, use the server's network address, for example `http://192.168.1.50:3000`. Your router's settings list each device's address.

1. Make and open your `.env` file, as [above](#making-your-settings-file-env).
2. Change the `ORIGIN` line to the address you'll type in the browser. It must match exactly:

   ```
   ORIGIN=http://192.168.1.50:3000
   ```

3. Because this address is plain `http://`, also remove the `#` at the start of this line:

   ```
   ALLOW_INSECURE_HTTP=true
   ```

   Only do this on your own home network.

4. Run `docker compose up -d` again.

Over plain `http://`, the camera and offline selling don't work. Phones and browsers only allow those over `https://`. For them, set up the next section.

## HTTPS with your own address

With a web address and HTTPS, the app works from anywhere: at home, at a market, on mobile data. Phones can scan barcodes with the camera and keep selling without signal. The app sets up the padlock (the certificate) for you and renews it by itself.

1. **Get a web address that points at your home.** A free one from [DuckDNS](https://www.duckdns.org) works well, such as `yourbakery.duckdns.org`. You can also use a domain you bought. Point it at your home's public IP address. DuckDNS has a small updater that keeps the address right if your IP changes.
2. **Forward ports 80 and 443** to the server in your router's settings. Search for "port forwarding" and your router's model if you're not sure how.
3. **Finish the setup page first** (see [First run](#first-run)). The internet address never shows the setup page, so nobody else can take it over.
4. **Edit `.env`.** Open it, or make it first, as in [Making your settings file](#making-your-settings-file-env). Remove the `#` from these two lines and fill them in:

   ```
   DOMAIN=yourbakery.duckdns.org
   ACME_EMAIL=you@example.com
   ```

   `DOMAIN` is just the address: no `https://` and no `/` at the end. `ACME_EMAIL` is where Let's Encrypt, which issues the certificate, can warn you about problems. You can leave the `ORIGIN` line as it is; with HTTPS the app sets it for you.

5. **Start the app with HTTPS:**

   ```
   docker compose -f docker-compose.yml -f docker-compose.caddy.yml up -d
   ```

   From now on, always use this longer command to start the app.

6. **Open `https://yourbakery.duckdns.org`** (your own address). The first visit can take up to a minute while the certificate is issued.

The same address works at home and away.

### Keeping it safe on the internet

- The sign-in page can be reached from anywhere. Use a long password for your own account.
- Give helpers their own accounts. Don't share yours.
- Sign-ins and PINs are rate-limited, so guessing is slow.
- Only ports 80 and 443 are open. The app's own port stays private.
- Keep the app up to date (see [Updating](#updating)).
- If a phone is lost, sign it out in Settings, then Devices.

### Using other ports

Most people never need this. To use other ports, set `HTTP_PORT`, `HTTPS_PORT` and `PUBLIC_PORT` in `.env`. They're listed in `.env.example` under "Optional: other ports".

- Let's Encrypt can only issue the certificate if port 80 or 443 from outside reaches the server. Forwarding outside port 443 to a different port on the server works.
- Set `PUBLIC_PORT` whenever the address you open includes a port, as in `https://yourbakery.duckdns.org:8443`.
- With a custom outside port, always open the `https://` address with its port. The automatic redirect from `http://` goes to the standard port.

A custom port means fewer bots knocking. It doesn't add security, so keep a long password either way.

### Can't forward ports?

A Cloudflare Tunnel can reach your server without opening any ports, but Cloudflare can see the traffic that passes through it. This guide doesn't cover setting one up.

## Helpers and phones

### Adding a helper

1. Open Settings, then Users, then Add a user.
2. Give them a username, a display name and a password.
3. Tick the parts of the app they can use: Selling, Orders, Kitchen, Inventory, Money or Admin. Someone who only sells at the market just needs Selling.

Helpers set their own PIN the first time they sign in. After that, the app locks itself when it hasn't been used for a while, and the PIN opens it again. You can change the lock time in Settings, then Security.

### Installing on a phone or tablet

Open the app's `https://` address in the phone's browser and sign in. Then:

- **Android (Chrome):** tap "Install app" when Chrome offers it, or use the ⋮ menu and choose "Add to Home screen".
- **iPhone and iPad (Safari):** tap Share, then "Add to Home Screen".

### Selling without signal

Open Selling mode once on each phone while it's online. After that, the phone keeps selling without signal and sends the sales when it's back online. Settings, then Payment types, shows "Offline selling: Ready on this device" when the address and browser can sell offline. That doesn't mean the phone is ready yet: it still needs Selling mode opened once while online.

- If a phone is lost before its sales were sent, those sales are lost with it.
- On iPhone, the installed app and Safari keep separate copies, so sell from the one you installed.

### Connected devices

A connected device keeps its own copy of your business. It works without signal and syncs with your server when it's back online. When the same thing was changed in both places, the newer change is kept.

- The server needs an `https://` address, and the account needs access to every part of the app.
- Settings, then Devices lists each connected device and when it last synced. If one is lost, disconnect it there. That stops it from syncing, but doesn't erase what's on it.
- After a backup is restored, connected devices have to connect again.

Developers: see [how syncing works](docs/sync-api.md).

### Barcode scanning

Scan barcodes with the camera in Add expense, Inventory and Add item, or type them in. USB and Bluetooth scanners work too, because they type the code and press Enter. The camera needs the `https://` address, or `localhost` on the server itself.

Suggested names for unknown barcodes come from Open Food Facts. This is off until you turn it on in Settings, then Expenses. When it's on, only the barcode is sent, and it's sent from the server, not from your phone.

## Updating

Open a terminal in the `cottage-core-business` folder and run the two commands that match how you start the app.

If you use HTTPS:

```
docker compose -f docker-compose.yml -f docker-compose.caddy.yml pull
docker compose -f docker-compose.yml -f docker-compose.caddy.yml up -d
```

If you don't:

```
docker compose pull
docker compose up -d
```

Your data and backups are kept. Before an update changes how the data is stored, the app makes a backup by itself.

Updates stay within the same major version, such as `1.x`. A new major version can need extra steps, so it only happens when you choose it. Read its release notes, then change `:1` to the new number on the `image:` line of `docker-compose.yml`.

The version you're running is shown in Settings, under About.

## Backups

The app backs itself up every day at 3 am and keeps the last 14. In Settings, then Backup, you can download a backup, make one now, or restore one.

Backups kept only on the server are lost if the server dies. Download one now and then and keep it somewhere else, or copy them to a NAS automatically.

### Copying backups to a NAS

1. Mount the NAS share on the server, for example at `/mnt/nas/bakery-backups`.
2. Add the folder to `.env`:

   ```
   BACKUP_COPY_PATH=/mnt/nas/bakery-backups
   ```

3. Add `-f docker-compose.backup.yml` to your start and update commands. For example, with HTTPS:

   ```
   docker compose -f docker-compose.yml -f docker-compose.caddy.yml -f docker-compose.backup.yml up -d
   ```

   Without HTTPS:

   ```
   docker compose -f docker-compose.yml -f docker-compose.backup.yml up -d
   ```

Settings, then Backup, shows whether the last copy reached the NAS.

### Restoring onto a new server

1. On the new server, follow [Install Docker](#install-docker), [Download the app](#download-the-app) and step 2 of [First run](#first-run).
2. If your backups are on a NAS, set it up as above and start the app with the NAS command **without HTTPS**, even if you normally use HTTPS:

   ```
   docker compose -f docker-compose.yml -f docker-compose.backup.yml up -d
   ```

   Your backups then show up in the list. (With HTTPS on, `localhost:3000` is closed and the restore page is blocked from outside, so the restore can't be done that way.)

3. On the new server, open <http://localhost:3000>.
4. Choose "Restore from a backup", pick one or upload a backup file, and confirm.
5. Sign in with your old account.
6. If you use HTTPS, start the app with your usual full command now.

## Troubleshooting

**A phone can't reach the app at home.**
Check that `ORIGIN` in `.env` matches the address you type exactly, including `http://` and the port, and that you ran `docker compose up -d` after changing it. Check that the server's firewall allows port 3000. On Windows, allow Docker Desktop through the firewall when it asks.

**The `https://` address doesn't work, or there's no padlock.**
Check that your web address points at your home's current IP address (DuckDNS shows it), and that the router forwards ports 80 and 443 to the server. Some internet providers block port 80. To see what went wrong, run `docker compose -f docker-compose.yml -f docker-compose.caddy.yml logs caddy`.

**"denied" when downloading the app.**
Run `docker logout ghcr.io`, then try again.

**I forgot my password.**
Anyone else with Admin can reset it in Settings, then Users. If you're the only Admin, there's no way to reset it yet, so keep your password somewhere safe. Consider giving a second trusted person Admin.

**The camera won't open.**
The camera needs the `https://` address. Over plain `http://` it's blocked by the browser. Also check that the browser has permission to use the camera.

**The app is empty after I renamed its folder.**
Rename it back to `cottage-core-business`. Your data is kept under the folder's original name.

## Stopping and uninstalling

To stop the app, run `down` in its folder with the same `-f` files as your start command. With HTTPS:

```
docker compose -f docker-compose.yml -f docker-compose.caddy.yml down
```

Without HTTPS:

```
docker compose down
```

If you also use the NAS file, add `-f docker-compose.backup.yml` too. Your data is kept. Start it again with your usual start command.

**Adding `-v` to that command (`down -v`) deletes all your data**, including the backups kept on the server and the HTTPS certificate. Only use it to remove the app for good, after downloading a backup.

## License and contributing

Cottage Core Business is free software under the [GNU Affero General Public License v3.0](LICENSE).

Bug reports and ideas are welcome as [GitHub issues](https://github.com/itskestrel/cottage-core-business/issues). Pull requests aren't accepted for now: see [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as [SECURITY.md](SECURITY.md) explains.

## For developers

You need Node.js 24.

```
npm install
npm run dev
npm run check
npm run lint
npm run test:unit
npm run test:e2e
npm run test:screens
```

To build and run the Docker image from source instead of downloading it:

```
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

Pushing a tag such as `v1.2.3` builds the image for amd64 and arm64, publishes it to `ghcr.io`, and drafts a GitHub release with the download zip.

### Code layout

- Business logic lives in `src/lib/core`. It must not import Node, SvelteKit or server code, so it can run anywhere.
- Pages load and save through `page.backend.ts` (and `layout.backend.ts`) files next to them. The server runs them for the browser through `/api/load` and `/api/action`. Pages that handle sessions, passwords and server backups (login, logout, lock, unlock, setup and restore, account password and PIN, no access, leaving Selling mode, and the users, devices and backup settings) still use SvelteKit's `+page.server.ts`.
- Screens ask for data through `src/lib/impl/transport.ts`, and use the device (camera, screen lock, saved choices) through `src/lib/impl/platform.ts`. Another build of the same screens can replace either file; `types.ts` beside them says what each must do.
- `node scripts/export-screens.mjs <folder> --overlay <your files>` copies the screens without the web server and lays your files over the copy. The pages listed above that still use `+page.server.ts` are left out, so bring your own `/unlock`, `/sell/enter` and `/sell/exit`, and a root `+layout.ts`. `npm run test:screens` does this with the example in `tests/screens/overlay`, on a database in the browser.
- `npm run check` and the unit tests enforce these rules, including the core-imports test.
