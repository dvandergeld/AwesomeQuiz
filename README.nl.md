# AwesomeQuiz

[English](README.md) · **Nederlands**

<p align="center">
  <img src="docs/screenshots/presenter-lobby.webp" alt="Welkomstscherm van de presentatie met game-PIN, QR-code, quizmaster en de spelers die meedoen" width="900">
</p>

Een zelf te hosten, realtime multiplayer-quizapp in één container. De quizmaster maakt quizzen in de browser en presenteert ze op een laptop of beamer. Deelnemers spelen mee op hun telefoon.

- **Beheer** (`/admin`): inloggen, quizzen maken (met afbeeldingen), instellingen (taal, thema, spelverloop), gebruikers en geschiedenis
- **Presentatiemodus** (`/host/<id>`): welkomstscherm met PIN en QR-code, vragen met afteltimer, antwoordverdeling, tussenstand en podium
- **Spelers** (`/`): meedoen via link, QR-code of de eenmalige 6-cijferige game-PIN. Een goed antwoord levert meer punten op naarmate je sneller antwoordt.

## Screenshots

### Presentatiemodus (laptop of beamer)

<table>
  <tr><td width="50%"><img src="docs/screenshots/presenter-question.webp" alt="Vraag met afteltimer en live aantal antwoorden"><br><sub>Vraag met afteltimer en live aantal antwoorden</sub></td><td width="50%"><img src="docs/screenshots/presenter-reveal.webp" alt="Antwoordverdeling en het juiste antwoord"><br><sub>Antwoordverdeling en het juiste antwoord</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/presenter-scoreboard.webp" alt="Tussenstand met stijgers en dalers"><br><sub>Tussenstand met stijgers en dalers</sub></td><td width="50%"><img src="docs/screenshots/presenter-podium.webp" alt="Podium met confetti"><br><sub>Podium met confetti</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/presenter-intermission.webp" alt="Tussenscherm om een ronde aan te kondigen"><br><sub>Tussenscherm om een ronde aan te kondigen</sub></td><td></td></tr>
</table>

### Op de telefoons van de spelers

<p align="center"><img src="docs/screenshots/phones.webp" alt="Meedoen met de PIN (of de QR-code scannen) · lobby · antwoorden · direct resultaat met punten en positie · eindstand"><br><sub>Meedoen met de PIN (of de QR-code scannen) · lobby · antwoorden · direct resultaat met punten en positie · eindstand</sub></p>

### Beheer

<table>
  <tr><td width="50%"><img src="docs/screenshots/admin-dashboard.webp" alt="Je quizzen, met een lopend spel dat je kunt hervatten"><br><sub>Je quizzen, met een lopend spel dat je kunt hervatten</sub></td><td width="50%"><img src="docs/screenshots/admin-editor.webp" alt="Quiz-editor met afbeeldingen, vraagtypes, tijdslimieten en punten"><br><sub>Quiz-editor met afbeeldingen, vraagtypes, tijdslimieten en punten</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/admin-image-editor.webp" alt="Afbeeldingen bijsnijden, uitlijnen en optimaliseren bij het uploaden"><br><sub>Afbeeldingen bijsnijden, uitlijnen en optimaliseren bij het uploaden</sub></td><td width="50%"><img src="docs/screenshots/admin-settings.webp" alt="Instellingen: naam, taal, logo en thema's"><br><sub>Instellingen: naam, taal, logo en thema's</sub></td></tr>
</table>

### Zes thema's

<p align="center"><img src="docs/screenshots/themes.webp" alt="Aurora, Oceaan, Zonsondergang, Woud, Middernacht en Hommel (geel/zwart)"><br><sub>Aurora, Oceaan, Zonsondergang, Woud, Middernacht en Hommel (geel/zwart)</sub></p>

## Snel starten met Docker

De kant-en-klare image staat op Docker Hub, voor `linux/amd64` en `linux/arm64` (bijv. Raspberry Pi):

```bash
docker run -d --name awesomequiz \
  -p 3000:3000 \
  -v awesomequiz-data:/data \
  -e ADMIN_PASSWORD='kies-een-lang-wachtwoord' \
  -e PUBLIC_URL='http://192.168.1.10:3000' \
  --restart unless-stopped \
  dvandergeld/awesomequiz:latest
```

Open daarna `http://<server>:3000/admin` en log in als `admin`. Heb je `ADMIN_PASSWORD` leeg gelaten, dan staat er een willekeurig wachtwoord in `docker logs awesomequiz`. Wijzig het wachtwoord direct onder **Instellingen → Mijn account**. De app staat standaard in het Engels; Nederlands kies je onder **Instellingen → Algemeen → Taal**.

### Zelf bouwen uit de broncode

```bash
cp .env.example .env        # pas PUBLIC_URL en ADMIN_PASSWORD aan
docker compose up -d --build
docker compose logs awesomequiz   # toont het admin-wachtwoord als je er zelf geen hebt ingesteld
```

> **Belangrijk:** zet `PUBLIC_URL` op het adres waarop telefoons de server kunnen bereiken (bijv. `http://192.168.1.10:3000` of `https://quiz.jouwdomein.nl`). Dat adres staat in de QR-code en de join-link.

### Taal en naam

- **Naam van de app**: aan te passen onder **Instellingen → Algemeen** (standaard *AwesomeQuiz*). De naam verschijnt in het beheer, op het presentatiescherm en op de telefoons.
- **Taal van het beheer**: Engels (standaard) of Nederlands, ook onder **Instellingen → Algemeen**. Dit is meteen de standaardtaal voor quizzen.
- **Taal per quiz**: in de editor onder **Quiz-instellingen → Taal van de quiz**. Het presentatiescherm en de telefoons van de spelers gebruiken dan die taal, los van de taal van het beheer.

### Thema's

Er zijn 6 kleurthema's: Aurora, Oceaan, Zonsondergang, Woud, Middernacht en Hommel (geel/zwart). Het standaardthema kies je onder **Instellingen → Uiterlijk**; per quiz kun je een ander thema kiezen onder **Quiz-instellingen**.

### Eigen logo

Onder **Instellingen → Uiterlijk → Logo** upload je een eigen logo (PNG, JPG, GIF of WebP, max 5 MB; een PNG met transparante achtergrond werkt het best). Het logo vervangt het standaardlogo in het beheer, op het presentatiescherm, op de telefoons en in het browsertabblad. Je kiest zelf of de app-naam ernaast blijft staan, en met **Standaardlogo herstellen** ga je terug naar het standaardlogo.

### Afbeeldingen: bijsnijden en optimaliseren bij het uploaden

Kies, sleep of plak je een afbeelding, dan opent een editor:
- **Bijsnijden** in 16:9, 4:3, 1:1 of de originele verhouding.
- **Verslepen** om de afbeelding binnen het kader uit te lijnen.
- **Zoomen** met de schuifbalk, het scrollwiel of door te knijpen.
- **Draaien** in stappen van 90°.

De browser verkleint de afbeelding daarna naar het formaat waarop hij getoond wordt en slaat hem op als WebP. Een telefoonfoto van 4 MB wordt meestal 150–300 kB, en metadata zoals de GPS-locatie verdwijnt. Originelen tot 40 MB zijn toegestaan.

- Afbeeldingen bij vragen kun je later opnieuw bijsnijden met **Bijsnijden**. Zo maak je ook eerder geüploade, zware afbeeldingen alsnog kleiner.
- Omslagafbeeldingen worden 16:9 en profielfoto's vierkant.
- Logo's behouden hun transparantie.
- Geanimeerde GIF's worden ongewijzigd geüpload, zodat ze blijven bewegen.
- De afbeelding van een vraag wordt al geladen tijdens de aankondiging van die vraag, zodat hij direct zichtbaar is.

### Tussenschermen

Via **Vraag toevoegen → Tussenscherm** (of het vraagtype rechts in de editor) voeg je tussen de vragen een scherm toe met een titel en optioneel tekst en een afbeelding. Handig om een ronde of onderwerp aan te kondigen. Een tussenscherm blijft staan tot je op *Volgende* klikt, het telt niet mee in de vraagnummering ("Vraag 3 van 10") en het levert geen punten op. De spelers zien de titel ook op hun telefoon.

### Profielfoto en quizmaster op het welkomstscherm

- Iedere beheerder of quizmaster kan onder **Instellingen → Mijn account** een profielfoto uploaden. De foto wordt in de browser vierkant bijgesneden en verkleind (512×512); daarbij worden ook metadata zoals de GPS-locatie verwijderd.
- Per quiz zet je onder **Quiz-instellingen → Welkomstscherm → Quizmaster tonen** de naam en foto van de quizmaster aan of uit (standaard uit). Getoond wordt de quizmaster die het spel start.

### Configuratie (omgevingsvariabelen)

| Variabele | Standaard | Betekenis |
|---|---|---|
| `ADMIN_USERNAME` | `admin` | Eerste beheerder (alleen bij de allereerste start) |
| `ADMIN_PASSWORD` | *(willekeurig, staat in de logs)* | Minimaal 10 tekens |
| `PUBLIC_URL` | *(adres van de request)* | Basis-URL voor QR-code en join-link |
| `COOKIE_SECURE` | `auto` | `auto`: beveiligde cookie zodra de app via HTTPS wordt geopend. `true`: alleen HTTPS (plus HSTS), aanbevolen voor gebruik via internet. `false`: nooit. |
| `TRUST_PROXY` | – | Zet op `1` achter een reverse proxy (Caddy, Traefik, nginx) |
| `MAX_PLAYERS` | `200` | Maximaal aantal spelers per spel |
| `MAX_UPLOAD_MB` | `5` | Maximale grootte van afbeeldingen |
| `SESSION_TTL_HOURS` | `12` | Hoe lang een beheerder ingelogd blijft |

Alle data (SQLite-database en geüploade afbeeldingen) staat in het volume `quizdata` (`/data`).

### HTTPS

Voor gebruik via internet zet je er een reverse proxy met TLS voor. Een voorbeeld met Caddy:

```
quiz.jouwdomein.nl {
    reverse_proxy awesomequiz:3000
}
```

Zet daarna **`TRUST_PROXY=1`**, **`PUBLIC_URL=https://quiz.jouwdomein.nl`** en `COOKIE_SECURE=true`. Achter een proxy zijn `TRUST_PROXY` en `PUBLIC_URL` allebei nodig. Zonder deze twee weigert de app de realtime verbinding van de browser: het adres dat de app ziet wijkt dan af van het adres in de adresbalk. De pagina toont dan "Geen verbinding" en de serverlogs zeggen precies wat je moet instellen.

WebSockets zijn aanbevolen maar niet verplicht: zonder WebSocket-ondersteuning valt de app automatisch terug op gewone HTTP-verzoeken (long-polling). Gebruik je nginx, geef dan de host en WebSockets door:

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

### Bijwerken

```bash
docker pull dvandergeld/awesomequiz:latest
```

Maak daarna de container opnieuw aan. Alleen herstarten houdt de oude image vast. In Portainer gebruik je **Recreate** met **Re-pull image** aan. Database-migraties lopen automatisch bij het opstarten, en je data in `/data` blijft bewaard. De draaiende versie zie je onder **Instellingen → Over deze app**.

## Stresstest

De image bevat een tool die veel spelers simuleert die een volledig spel spelen tegen je server: meedoen, elke vraag beantwoorden, scorebord en podium. De tool meet de reactietijden en ook de CPU, het geheugen en de vertraging van de server. Draai hem vanaf **een andere computer** dan de server, zodat de gesimuleerde spelers niet met de server om CPU concurreren:

```bash
docker run --rm -it --entrypoint node dvandergeld/awesomequiz \
  tools/loadtest.mjs --url https://quiz.jouwdomein.nl --username admin --password 'je-wachtwoord' --players 200
```

| Optie | Standaard | |
|---|---|---|
| `--players` | `50` | aantal gesimuleerde spelers |
| `--questions` | `3` | aantal vragen |
| `--join-rate` | `5` | spelers die per seconde meedoen (de server staat 400 aanmeldingen per minuut per IP-adres toe, dus blijf op 6 of lager) |
| `--answer-time` | `8` | spelers antwoorden op een willekeurig moment binnen dit aantal seconden |
| `--transport` | `auto` | `auto` (zoals browsers), `websocket` of `polling` |
| `--keep` | | de tijdelijke testquiz bewaren |

- De tool maakt een tijdelijke quiz *Load test* aan en verwijdert die daarna weer. Het gespeelde spel blijft wel zichtbaar onder **Geschiedenis**.
- Een spel staat standaard 200 spelers toe. Wil je met meer testen, stel dan eerst `MAX_PLAYERS` in op de server.
- De uitslag wordt ook op de server bewaard: zie **Serverstatus** hieronder.
- Gebruik een beheerdersaccount, anders ontbreken de servercijfers (CPU, geheugen).
- Draai de test niet tijdens een quizavond: hij belast je server echt.

**Zo lees je de uitkomst:**
- Reactietijden onder ~250 ms voelen direct aan; onder ~1 seconde is prima voor een quiz.
- Een vertraging van de server (p99) boven ~100 ms of een CPU rond 100% betekent dat de server aan zijn grens zit.

**Referentiewaarden** (versie 1.3.0, server en gesimuleerde spelers op dezelfde machine met 4 kernen, 3 vragen):

| Spelers | Uitslag op alle telefoons (95%) | Langste stilstand server | CPU-piek (één kern) | Geheugen |
|---:|---:|---:|---:|---:|
| 200 | 12 ms | 20 ms | 8% | 85 MB |
| 500 | 23 ms | 31 ms | 8% | 117 MB |
| 1000 | 57 ms | 59 ms | 13% | 128 MB |

Op een kleine cloudserver (1 vCPU, 512 MB) heeft de app zelf ruim genoeg reserve voor honderden spelers. In de praktijk is eerder de wifi op de locatie of de reverse proxy de grens dan de app.

## Serverstatus

<p align="center"><img src="docs/screenshots/admin-server-status.webp" alt="Pagina Serverstatus tijdens een loadtest: live grafieken van CPU, geheugen, vertraging en spelers" width="900"></p>

Beheerders vinden **Serverstatus** in het menu van het beheer. De pagina ververst elke 2 seconden en toont:
- **Live cijfers**, elk met een statuslabel (*Rustig*, *Druk* of *Aan de grens*): CPU (als deel van één kern), geheugen (ten opzichte van de geheugenlimiet van de container, als die is ingesteld), vertraging van de server (event loop, p99), verbonden spelers en lopende spellen, versie en uptime.
- **Grafieken van het afgelopen kwartier** voor CPU, geheugen, vertraging en spelers. Wijs een grafiek aan voor de precieze waarden, of open *Toon als tabel*. De server verzamelt de cijfers zelf, dus de geschiedenis is er ook als de pagina tijdens de quiz dicht was.
- **Lopende spellen**, met quiz, quizmaster, huidige vraag en verbonden spelers.
- **Uitslagen van loadtests**, die de stresstest-tool automatisch opslaat. Elke uitslag krijgt een oordeel, en je kunt hem openklappen voor alle reactietijden en servercijfers.

Elke uitslag krijgt een oordeel (*Prima*, *Matig* of *Problemen*). Klap een uitslag open om te zien **waarom**: elk criterium met de gemeten waarde en de norm. Onder *Hoe wordt het oordeel bepaald?* op de pagina staan alle normen:

| Criterium | Prima | Matig |
|---|---|---|
| Alle spelers konden meedoen, geen fouten | ja | – (anders Problemen) |
| Verbroken verbindingen | 0 | tot 1% van de spelers |
| Doorgeven aan alle telefoons na *Volgende* (p95, servertijd) | ≤ 250 ms | ≤ 1000 ms |
| Verschil tussen telefoons bij automatische stappen (p95) | ≤ 250 ms | ≤ 1000 ms |
| Vertraging van de server (event loop p99, piek) | ≤ 50 ms | ≤ 100 ms |
| CPU-piek (één kern) | ≤ 70% | ≤ 90% |

De tool meet vóór de test de netwerk-rondreis tussen de testcomputer en de server en trekt die af. Het oordeel gaat dus over de server, niet over de plek vanwaar je test. De aanmeldtijd wordt getoond maar niet beoordeeld: die bevat het opzetten van een (beveiligde) verbinding.

Voor monitoringtools zijn dezelfde cijfers als JSON beschikbaar via `/api/admin/stats` (alleen voor beheerders).

## Publiceren op Docker Hub

De workflow `.github/workflows/docker-publish.yml` bouwt de image voor `linux/amd64` en `linux/arm64`, pusht hem naar Docker Hub en werkt daar de beschrijving bij (uit `DOCKERHUB.md`).

Eenmalig instellen in GitHub onder **Settings → Secrets and variables → Actions**:

| Soort | Naam | Waarde |
|---|---|---|
| Variable | `DOCKERHUB_IMAGE` | bijv. `jouwnaam/awesomequiz` |
| Secret | `DOCKERHUB_USERNAME` | je Docker Hub-gebruikersnaam |
| Secret | `DOCKERHUB_TOKEN` | een Docker Hub *personal access token* met scope **Read, Write, Delete** |

Een release maak je op GitHub (**Releases → Draft a new release**) met een nieuwe tag zoals `v1.2.0`, of door de tag zelf te pushen:

```bash
git tag v1.0.0
```
```bash
git push origin v1.0.0
```

Dat publiceert de tags `1.0.0`, `1.0`, `1` en `latest`. De GitHub-tag is de enige bron voor het versienummer: release `v1.1.0` levert Docker-tag `1.1.0` op, en de app toont dan onder **Instellingen → Over deze app** ook *v1.1.0*. Het versienummer staat als bestand ín de image, zodat tools die bij het opnieuw aanmaken van een container de omgevingsvariabelen meenemen (zoals Portainer) geen oud nummer kunnen blijven tonen. Images die je zelf bouwt uit de broncode (bijv. een Portainer-stack met `build: .`) tonen het versienummer uit `package.json`; dat wordt bij elke wijziging bijgewerkt. Komen release-tag en `package.json` niet overeen, dan geeft de publicatie-workflow een waarschuwing. Daarnaast draait `.github/workflows/ci.yml` bij elke push de tests, bouwt de image en voert een rooktest uit op de container.

## Lokaal ontwikkelen

Vereist Node.js 22.13 of nieuwer. Er is geen build-stap.

```bash
npm install
ADMIN_PASSWORD=een-lang-wachtwoord npm run dev
```

```bash
npm test
```

## Zo werkt een spel

1. **Beheer → Start** bij een quiz. De presentatie opent met de PIN, de QR-code en de spelers die binnenkomen. Klik op een speler om die te verwijderen, of vergrendel het spel met het slotje.
2. Spelers scannen de QR-code (of gaan naar het adres en vullen de PIN in), kiezen een bijnaam en tikken op hun avatar om een andere te kiezen.
3. Per vraag krijg je eerst een korte aankondiging (5 sec), daarna gaat de timer lopen. Op de telefoon staan de vraag en de antwoordknoppen.
4. Als iedereen heeft geantwoord of de tijd op is, toont het scherm de antwoordverdeling. Elke speler ziet op de eigen telefoon goed/fout, de verdiende punten, de reeks en de huidige positie.
5. Tussenstand → volgende vraag → … → podium met confetti. De uitslag komt in **Geschiedenis**.

**Bediening van de presentatie:** `Spatie`/`→` = volgende · `F` = volledig scherm · `M` = geluid aan/uit. Rechtsonder staan knoppen voor vergrendelen, geluid, volledig scherm en stoppen.

### Puntentelling

- Goed antwoord: tussen **500 en 1.000 punten**, afhankelijk van de snelheid (direct antwoorden = 1.000, op de valreep = 500)
- **Dubbele punten** per vraag instelbaar (tot 2.000), of **geen punten** voor een opwarmvraag
- **Reeksbonus** (aan/uit te zetten): +100 per opeenvolgend goed antwoord, maximaal +500
- De server meet de tijd, zodat de klok van de telefoon geen invloed heeft

## Beveiliging

- Wachtwoorden worden gehasht met **scrypt**. Na 5 mislukte pogingen vanaf hetzelfde IP-adres wordt dat IP-adres 15 minuten voor dat account geblokkeerd. Een aanvaller kan de echte gebruiker zo niet buitensluiten. Bij 50 mislukte pogingen in totaal (vanaf alle adressen samen) gaat het account 15 minuten op slot. Daarnaast is er een rate limit op inloggen, uploads en de API.
- Een geopend presentatiescherm verliest direct de bediening als je uitlogt, je wachtwoord wijzigt of de gebruiker wordt verwijderd.
- Sessies zijn willekeurige tokens; in de database staat alleen de hash. De cookie is `HttpOnly` en `SameSite=Strict`, en `Secure` + `__Host-`-prefix via HTTPS. Bij een wachtwoordwijziging worden andere sessies uitgelogd.
- **CSRF-bescherming**: same-origin-controle plus een verplichte custom header op alle wijzigende API-calls
- **Strikte Content-Security-Policy** zonder inline scripts. Alle gebruikersinvoer wordt als tekst gerenderd (nooit via `innerHTML`), dus geen XSS via bijnamen of quizteksten.
- **Uploads** worden gecontroleerd op magic bytes (alleen PNG/JPG/GIF/WebP; SVG wordt geweigerd), krijgen een willekeurige naam en worden geserveerd met `nosniff` en een sandbox-CSP
- **WebSockets** weigeren cross-origin verbindingen. Hostacties vereisen een ingelogde eigenaar.
- **Spelintegriteit**: spelers krijgen pas na afloop van een vraag te zien welk antwoord goed was. Je kunt maar één keer antwoorden, alleen binnen de tijd. Brute-forcen van de PIN wordt afgeremd per IP. De PIN werkt niet meer zodra het spel is beëindigd.
- Rollen: een **beheerder** beheert gebruikers en instellingen; een **quizmaster** ziet alleen de eigen quizzen
- De Docker-container draait als non-root met een read-only filesystem, zonder Linux-capabilities en met `no-new-privileges`

## Techniek

Eén Node.js-applicatie (Express + Socket.IO) die zowel de API als de frontend serveert. Opslag gebeurt in SQLite (ingebouwd in Node). De frontend is vanilla JavaScript met ES-modules, zonder build-stap of framework. Het geluid wordt gesynthetiseerd met de Web Audio API, dus er zijn geen audiobestanden nodig.

```
src/            server: auth, API, quizopslag, uploads, game-engine (src/game)
public/         frontend: admin, host (presentatie), play (telefoon)
test/           unit- en integratietests (inclusief een volledig spel via sockets)
```
