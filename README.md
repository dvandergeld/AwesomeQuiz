# AwesomeQuiz

**English** · [Nederlands](README.nl.md)

<p align="center">
  <img src="docs/screenshots/presenter-lobby.webp" alt="Presenter welcome screen with the game PIN, QR code, quiz master and the players who joined" width="900">
</p>

A self-hosted, realtime multiplayer quiz app in a single container. The quiz master creates quizzes in the browser and presents them on a laptop or projector; players join with their phones.

- **Admin** (`/admin`): log in, create quizzes (with images and intermission screens), settings (language, theme, logo, gameplay), users and history
- **Presenter mode** (`/host/<id>`): welcome screen with PIN and QR code, questions with a countdown, answer distribution, scoreboard and podium
- **Players** (`/`): join via link, QR code or the single-use 6-digit game PIN. Correct answers score more points the faster you answer.

## Screenshots

### Presenter mode (laptop or projector)

<table>
  <tr><td width="50%"><img src="docs/screenshots/presenter-question.webp" alt="Question with countdown and live answer count"><br><sub>Question with countdown and live answer count</sub></td><td width="50%"><img src="docs/screenshots/presenter-reveal.webp" alt="Answer distribution and the correct answer"><br><sub>Answer distribution and the correct answer</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/presenter-scoreboard.webp" alt="Scoreboard with rank changes"><br><sub>Scoreboard with rank changes</sub></td><td width="50%"><img src="docs/screenshots/presenter-podium.webp" alt="Podium with confetti"><br><sub>Podium with confetti</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/presenter-intermission.webp" alt="Intermission screen to announce a round"><br><sub>Intermission screen to announce a round</sub></td><td></td></tr>
</table>

### On the players' phones

<p align="center"><img src="docs/screenshots/phones.webp" alt="Join with the PIN (or scan the QR code) · lobby · answer · instant feedback with points and rank · final result"><br><sub>Join with the PIN (or scan the QR code) · lobby · answer · instant feedback with points and rank · final result</sub></p>

### Admin

<table>
  <tr><td width="50%"><img src="docs/screenshots/admin-dashboard.webp" alt="Your quizzes, with a running game you can resume"><br><sub>Your quizzes, with a running game you can resume</sub></td><td width="50%"><img src="docs/screenshots/admin-editor.webp" alt="Quiz editor with images, question types, time limits and points"><br><sub>Quiz editor with images, question types, time limits and points</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/admin-image-editor.webp" alt="Crop, position and optimise images while uploading"><br><sub>Crop, position and optimise images while uploading</sub></td><td width="50%"><img src="docs/screenshots/admin-settings.webp" alt="Settings: name, language, logo and themes"><br><sub>Settings: name, language, logo and themes</sub></td></tr>
</table>

### Six themes

<p align="center"><img src="docs/screenshots/themes.webp" alt="Aurora, Ocean, Sunset, Forest, Midnight and Bumblebee (yellow/black)"><br><sub>Aurora, Ocean, Sunset, Forest, Midnight and Bumblebee (yellow/black)</sub></p>

## Quick start with Docker

The ready-made image is on Docker Hub for `linux/amd64` and `linux/arm64` (e.g. Raspberry Pi):

```bash
docker run -d --name awesomequiz \
  -p 3000:3000 \
  -v awesomequiz-data:/data \
  -e ADMIN_PASSWORD='choose-a-long-password' \
  -e PUBLIC_URL='http://192.168.1.10:3000' \
  --restart unless-stopped \
  dvandergeld/awesomequiz:latest
```

Then open `http://<server>:3000/admin` and log in as `admin`. If you left `ADMIN_PASSWORD` empty, a random password is printed in `docker logs awesomequiz`. Change it right away under **Settings → My account**.

> **Important:** set `PUBLIC_URL` to the address phones use to reach the server, e.g. `http://192.168.1.10:3000` or `https://quiz.example.com`. That address goes into the QR code and the join link.

### Build from source

```bash
cp .env.example .env        # adjust PUBLIC_URL and ADMIN_PASSWORD
docker compose up -d --build
docker compose logs awesomequiz   # shows the admin password if you did not set one
```

## Features

### Language and name

- **App name**: change it under **Settings → General** (default *AwesomeQuiz*). The name appears in the admin, on the presentation screen and on the phones.
- **Admin language**: English (default) or Dutch, also under **Settings → General**. This is also the default language for quizzes.
- **Language per quiz**: in the editor under **Quiz settings → Quiz language**. The presentation screen and the players' phones then use that language, independently of the admin language.

### Themes and logo

- **6 colour themes**: Aurora, Ocean, Sunset, Forest, Midnight and Bumblebee (yellow/black). Pick a default theme under **Settings → Appearance**, or override it per quiz under **Quiz settings**.
- **Custom logo**: under **Settings → Appearance → Logo** you can upload your own logo (PNG, JPG, GIF or WebP, max 5 MB; a PNG with a transparent background works best). It replaces the built-in logo in the admin, on the presentation screen, on the phones and in the browser tab. You choose whether the app name stays next to it; **Restore default logo** brings the original back.

### Images: crop and optimise while uploading

Choosing, dropping or pasting an image opens an editor:
- **Crop** to 16:9, 4:3, 1:1 or the original ratio.
- **Drag** to position the image within the frame.
- **Zoom** with the slider, scroll wheel or a pinch.
- **Rotate** in 90° steps.

The browser then scales the image down to the size it is shown at and saves it as WebP. A 4 MB phone photo typically becomes 150–300 kB, and metadata such as GPS location is removed. Originals up to 40 MB are accepted.

- Question images can be re-cropped later with **Crop**. This also shrinks images that were uploaded before this feature existed.
- Covers are cropped to 16:9 and profile photos to a square.
- Logos keep their transparency.
- Animated GIFs are uploaded unchanged so they keep moving.
- Question images are preloaded during the question's announcement, so they appear immediately.

### Intermission screens

Use **Add question → Intermission** (or the question type on the right in the editor) to add a screen between questions with a title and, optionally, text and an image. Handy for announcing a round or topic. An intermission stays on screen until you click *Next*. It is not counted in the question numbering ("Question 3 of 10") and awards no points. Players also see it on their phones.

### Profile photo and quiz master on the welcome screen

- Every administrator or quiz master can upload a profile photo under **Settings → My account**. The browser crops it to a square and scales it down (512×512), which also strips metadata such as GPS location.
- Per quiz, **Quiz settings → Welcome screen → Show quiz master** turns the quiz master's name and photo on the welcome screen on or off (off by default). It shows the quiz master who starts the game.

## Configuration (environment variables)

| Variable | Default | Description |
|---|---|---|
| `ADMIN_USERNAME` | `admin` | First administrator (only on the very first start) |
| `ADMIN_PASSWORD` | *(random, printed in the logs)* | At least 10 characters |
| `PUBLIC_URL` | *(address of the request)* | Base URL for the QR code and join link |
| `COOKIE_SECURE` | `auto` | `auto`: secure cookie whenever the app is opened over HTTPS. `true`: HTTPS only (plus HSTS), recommended for internet-facing installs. `false`: never. |
| `TRUST_PROXY` | – | Set to `1` behind a reverse proxy (Caddy, Traefik, nginx) |
| `MAX_PLAYERS` | `200` | Maximum number of players per game |
| `MAX_UPLOAD_MB` | `5` | Maximum image size |
| `SESSION_TTL_HOURS` | `12` | How long an administrator stays logged in |

All data (SQLite database and uploaded images) lives in the `/data` volume.

### HTTPS and reverse proxies

For internet-facing installs, put a reverse proxy with TLS in front of the app. A Caddy example:

```
quiz.example.com {
    reverse_proxy awesomequiz:3000
}
```

Then set **`TRUST_PROXY=1`**, **`PUBLIC_URL=https://quiz.example.com`** and `COOKIE_SECURE=true`. Behind a proxy you need both `TRUST_PROXY` and `PUBLIC_URL`. Without them, the app refuses the browser's realtime connection, because the address the app sees differs from the one in the address bar. The page then shows "Can't connect", and the server logs say exactly what to set.

WebSockets are recommended but not required: without WebSocket support the app automatically falls back to plain HTTP requests (long-polling). With nginx, pass on the host and WebSockets:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 1h;
}
```

### Updating

```bash
docker pull dvandergeld/awesomequiz:latest
```

Then recreate the container. A restart alone keeps the old image. In Portainer, use **Recreate** with **Re-pull image** enabled. Database migrations run automatically on startup, and your data in `/data` is kept. The running version is shown under **Settings → About this app**.

## How a game works

1. Click **Start** on a quiz in the admin. The presentation opens with the PIN, the QR code and the players as they join. Click a player to remove them, or lock the game with the padlock.
2. Players scan the QR code (or go to the address and enter the PIN), choose a nickname and tap their avatar to pick another one.
3. Each question is first announced briefly (5 seconds), then the timer starts. The phones show the question and the answer buttons.
4. When everyone has answered or time is up, the screen shows the answer distribution. Each player sees on their own phone whether they were right, the points they earned, their streak and their current position.
5. Scoreboard → next question → … → podium with confetti. The results are saved under **History**.

**Presenter controls:** `Space`/`→` = next · `F` = full screen · `M` = sound on/off. Buttons in the bottom-right corner lock the game, toggle sound and full screen, and end the game.

### Scoring

- Correct answer: between **500 and 1,000 points**, depending on speed (instant answer = 1,000, at the buzzer = 500)
- **Double points** can be set per question (up to 2,000), or **no points** for a warm-up question
- **Streak bonus** (can be turned off): +100 per consecutive correct answer, up to +500
- The server measures the time, so the phone's clock has no influence

## Security

- Passwords are hashed with **scrypt**. After 5 failed attempts from the same IP address, that IP is blocked for that account for 15 minutes, so an attacker cannot lock out the real user. After 50 failed attempts in total (from all addresses together), the account is locked for 15 minutes. Logins, uploads and the API are also rate-limited.
- An open presentation screen loses control immediately when you log out, change your password or the user is deleted.
- Sessions are random tokens; only a hash is stored in the database. The cookie is `HttpOnly` and `SameSite=Strict`, plus `Secure` and the `__Host-` prefix over HTTPS. Changing your password logs out other sessions.
- **CSRF protection**: same-origin check plus a mandatory custom header on every state-changing API call
- **Strict Content Security Policy** without inline scripts. All user input is rendered as text (never via `innerHTML`), so nicknames and quiz texts cannot inject scripts (XSS).
- **Uploads** are checked by their magic bytes (PNG/JPG/GIF/WebP only; SVG is rejected), get a random name and are served with `nosniff` and a sandbox CSP
- **Realtime connections** from other origins are refused. Presenter actions require the logged-in owner.
- **Game integrity**: players only learn the correct answer after the question ends. Each player can answer once, and only in time. PIN guessing is rate-limited per IP, and a PIN stops working once its game has ended.
- Roles: an **administrator** manages users and settings; a **quiz master** only sees their own quizzes
- The Docker container runs as non-root with a read-only filesystem, no Linux capabilities and `no-new-privileges`. npm is removed from the runtime image.

## Load testing

The image includes a tool that simulates many players playing a complete game against your server (joining, answering every question, scoreboard and podium). It reports response times as well as the server's CPU, memory and event loop delay. Run it from **another computer** than the server, so the simulated players do not compete with the server for CPU:

```bash
docker run --rm -it --entrypoint node dvandergeld/awesomequiz \
  tools/loadtest.mjs --url https://quiz.example.com --username admin --password 'your-password' --players 200
```

| Option | Default | |
|---|---|---|
| `--players` | `50` | number of simulated players |
| `--questions` | `3` | questions to play |
| `--join-rate` | `5` | players joining per second (the server allows 400 joins per minute from one IP address, so stay at 6 or below) |
| `--answer-time` | `8` | players answer at a random moment within this many seconds |
| `--transport` | `auto` | `auto` (like browsers), `websocket` or `polling` |
| `--keep` | | keep the temporary test quiz |

- The tool creates a temporary quiz called *Load test* and deletes it afterwards. The finished game stays visible under **History**.
- A game allows 200 players by default. To test more, set `MAX_PLAYERS` on the server first.
- The result is also stored on the server: see **Server status** below.
- Use an administrator account, otherwise the server figures (CPU, memory) are not shown.
- Run it outside quiz evenings: it uses your server for real.

**How to read the results:**
- Response times under ~250 ms feel instant; under ~1 s is fine for a quiz.
- An event loop delay (p99) above ~100 ms, or CPU close to 100 %, means the server is at its limit.

**Reference results** (version 1.3.0, server and simulated players on the same 4-core machine, 3 questions):

| Players | Result on all phones (95%) | Longest server pause | CPU peak (one core) | Memory |
|---:|---:|---:|---:|---:|
| 200 | 12 ms | 20 ms | 8 % | 85 MB |
| 500 | 23 ms | 31 ms | 8 % | 117 MB |
| 1000 | 57 ms | 59 ms | 13 % | 128 MB |

On a small cloud server (1 vCPU, 512 MB) the app itself has plenty of headroom for hundreds of players. In practice, the venue's Wi-Fi and the reverse proxy are more likely to be the limit than the app.

## Server status

<p align="center"><img src="docs/screenshots/admin-server-status.webp" alt="Server status page during a load test: live CPU, memory, delay and player charts" width="900"></p>

Administrators find **Server status** in the admin menu. The page refreshes every 2 seconds and shows:
- **Live figures**, each with a status label (*Calm*, *Busy* or *At its limit*): CPU (as a share of one core), memory (compared with the container's memory limit, when one is set), server delay (event loop, p99), connected players and running games, version and uptime.
- **Charts of the last 15 minutes** for CPU, memory, delay and players. Point at a chart to see exact values, or open *Show as table*. The server collects these figures itself, so the history is there even if the page was closed during the quiz.
- **Running games**, with quiz, quiz master, current question and connected players.
- **Load test results**, which the load test tool stores automatically. Each result gets a verdict, and you can expand it for all response times and server figures.

Each result gets a verdict (*Good*, *Borderline* or *Problems*). Expand a result to see **why**: every criterion with its measured value and norm. *How is the verdict decided?* on the page lists all norms:

| Criterion | Good | Borderline |
|---|---|---|
| All players could join, no errors | yes | – (otherwise Problems) |
| Disconnects | 0 | up to 1% of players |
| Delivery to all phones after *Next* (p95, server time) | ≤ 250 ms | ≤ 1000 ms |
| Difference between phones for automatic steps (p95) | ≤ 250 ms | ≤ 1000 ms |
| Server delay (event loop p99, peak) | ≤ 50 ms | ≤ 100 ms |
| CPU peak (one core) | ≤ 70 % | ≤ 90 % |

The tool measures the network round trip between the test computer and the server before the test and subtracts it, so the verdict is about the server and not about where you ran the test. Joining time is shown but not judged: it includes setting up a (secure) connection.

The same figures are available as JSON for monitoring tools at `/api/admin/stats` (administrators only).

## Publishing to Docker Hub

The workflow `.github/workflows/docker-publish.yml` builds the image for `linux/amd64` and `linux/arm64`, pushes it to Docker Hub and updates the description there (from `DOCKERHUB.md`).

One-time setup in GitHub under **Settings → Secrets and variables → Actions**:

| Type | Name | Value |
|---|---|---|
| Variable | `DOCKERHUB_IMAGE` | e.g. `yourname/awesomequiz` |
| Secret | `DOCKERHUB_USERNAME` | your Docker Hub username |
| Secret | `DOCKERHUB_TOKEN` | a Docker Hub *personal access token* with scope **Read, Write, Delete** |

To release, create a release on GitHub (**Releases → Draft a new release**) with a new tag such as `v1.2.0`, or push the tag yourself:

```bash
git tag v1.2.0
```
```bash
git push origin v1.2.0
```

This publishes the Docker tags `1.2.0`, `1.2`, `1` and `latest`.

**Versions:**
- The GitHub tag is the source of the version number. Release `v1.2.0` produces Docker tag `1.2.0`, and the app shows *v1.2.0* under **Settings → About this app**.
- The version is stored as a file inside the image, so tools that copy environment variables when recreating a container (such as Portainer) cannot keep showing an old number.
- Images you build yourself from source show the version from `package.json`. If the release tag and `package.json` differ, the publish workflow shows a warning.

`.github/workflows/ci.yml` runs the tests on every push, builds the image and smoke-tests the container.

## Local development

Requires Node.js 22.13 or newer. There is no build step.

```bash
npm install
ADMIN_PASSWORD=a-long-password npm run dev
```

```bash
npm test
```

## Tech stack

The whole app is a single Node.js application (Express + Socket.IO) that serves both the API and the frontend.
- **Storage:** SQLite, built into Node.
- **Frontend:** vanilla JavaScript with ES modules, without a build step or framework.
- **Sound:** synthesised with the Web Audio API, so there are no audio files.

```
src/            server: auth, API, quiz storage, uploads, game engine (src/game)
public/         frontend: admin, host (presentation), play (phone)
test/           unit and integration tests (including a full game over sockets)
```
