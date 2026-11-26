# Thanksgiving Family Reunion: photo booth + Feast Feud

A self-hosted party kit you run from one laptop or a small home server:

- **Photo booth**: single photos or strips of 4 with a countdown. It prints 4×6 sheets with a footer you can change, gives guests a QR code to save the photo on their phone, keeps every photo in a gallery, and can swap the background behind people (no green screen). Comes with an admin panel, a print queue and a Windows print agent for the booth computer.
- **Feast Feud**: a family survey game show. The question board goes on the TV and the host runs it from a phone. It has flipping answers, strikes with a buzzer, a steal round, double and triple rounds, a Fast Feast bonus round, emoji reactions, sound effects and celebrations. **There are no built-in questions**: you write your own in the editor.

Nothing needs the internet during the party. Fonts, sounds and the background-removal models are all served locally.

---

## Quick start

Pick **one** of these. Each takes about five minutes.

### A. Docker (Linux server, Mac or Windows with Docker Desktop)
```bash
git clone https://github.com/henrybash/feast-feud.git
cd feast-feud
cp .env.example .env        # then open .env and set ADMIN_PASSWORD, BOOTH_KEY, STAFF_PIN (and HOST_PIN if you like)
docker compose up -d --build
```
Open `http://localhost:3000` (or `http://<server-address>:3000` from another device).
Photos, questions and settings are stored in `./data`. Update later with `git pull && docker compose up -d --build`.

### B. Node.js (any computer)
1. Install **Node.js 22 LTS or newer** from <https://nodejs.org>.
2. Download this repository (green **Code** button → *Download ZIP*, then unzip) or `git clone` it.
3. Copy `.env.example` to `.env` and fill it in (optional for a quick try).
4. Windows: double-click **`Start-Reunion.bat`**. Anywhere else, in a terminal in the folder:
   ```bash
   npm install
   npm start
   ```
5. Your browser opens `http://localhost:3000`. Leave the server window open during the party; closing it stops everything.

### C. One-file Docker installer (copy a single file to a Linux machine)
Build it with `bash tools/make-docker-installer.sh` (Git Bash on Windows). This creates `dist/thanksgiving-docker.sh`. Copy that one file to the server and run `bash thanksgiving-docker.sh`. It picks a free port, makes random passwords, and prints every address. See [Docker](#4-docker-optional) below.

### Then: add your questions
Open the **editor** at `/feud/editor` (or tap *Open the editor* on the host remote). Write questions with up to 8 answers each, scoring them "out of 100 people surveyed", or **import** a text or `.json` file (format below). Add up to 5 Fast Feast questions too, or the bonus round will use your first five main questions.

---

## 1. Before the party

- **Pick the addresses.** Phones (the host remote, photo QR codes) and the booth computer need to reach the server. Use the same Wi-Fi, or put it behind an https address such as a Cloudflare Tunnel. Set `PUBLIC_URL` in `.env` if the automatic address is wrong.
- **Change the default passwords** in `.env`. `ADMIN_PASSWORD` protects the booth admin. `BOOTH_KEY` pairs the booth computer. `STAFF_PIN` opens the staff panel on the booth screen, and leaving it empty turns that panel off. `HOST_PIN` keeps guests off the game remote.

### Printer
- In Windows **Settings → Printers**, set your 4×6 photo printer as the **default printer**. In its *Printing preferences*, set the paper to **4×6 in / 10×15 cm** and turn on **borderless** if it has that option.
- Every print is one 4×6 sheet. A **strip** prints as two identical 2×6 strips on one sheet, so cut it down the middle of the coloured band. A **single** prints as a 6×4 photo.

---

## 2. Photo booth

The booth comes with an **admin panel, print service and staff tools**: a print queue, a Windows
print agent, printer and paper status, a live camera snapshot, messages on the booth screen,
lock/unlock, photos, host galleries, email and the print design. Everything is Thanksgiving-themed.

| What | Where |
|---|---|
| **Booth admin** | `<server>/remote-admin`: sign in with `ADMIN_PASSWORD` |
| **Booth screen** | the booth computer, via **Start-Booth.bat** (below) |
| **Staff panel** | on the booth screen, tap the title 3 times and enter `STAFF_PIN` |

### The booth computer (webcam + 4×6 printer)
1. Sign in to the **booth admin**, go to **Settings → Booth computer**, and download the zip. The server address and booth key are already filled in.
2. Unzip it on the booth computer (e.g. the Desktop) and double-click **Start-Booth.bat**. It:
   - starts the **print agent** (a minimised window), which prints on the computer's **Windows default printer** and reports the printer, queue and paper to the admin,
   - **pairs** the computer with the server the first time (using the booth key),
   - opens the booth **full screen** in Chrome, printing with no dialog. **Alt+F4** closes it.
3. In the admin **Overview**, check for *Booth screen: Online* and *Printer: Ready*, then take a test print.

The same files are in the `booth-pc` folder. Edit `booth-settings.txt` there by hand if you prefer.
If the server runs on the booth computer itself, use `BOOTH_URL=http://localhost:3000` with no key.

### Admin highlights
- **Design**: footer title and second line, Script / Classic / ALL CAPS, frame colour (brown, cranberry, pumpkin, gold) and maple leaves, with a live preview of the strip and the single.
- **Overview**: lock the booth ("The booth is closed."), live camera, paper counter (*New pack loaded*), print queue (approve, cancel, retry), reload the booth screen.
- **Settings**: features (print, QR, email, single, strip), timers, mirror, max prints per photo, hold prints for approval, email (SMTP), and the booth computer download.
- **Photos / Galleries / Messages / Activity**: browse and delete photos, make a shareable gallery per family, send a message to the booth screen, and see what happened when.

### Virtual backgrounds (no green screen)
The booth can find the people in the picture and put a Thanksgiving scene behind them, live in
the viewfinder and at full quality in the print. Turn it on in **admin → Backgrounds**.
- **Scenes:** five painted scenes: *Autumn woods*, *Pumpkin patch*, *Harvest table*, *Golden leaves* and *Give Thanks*. Choose which ones are offered and the ★ default. You can also **upload your own photos** (e.g. the family farm).
- **On the booth screen:** guests pick a background under the viewfinder, or "No background". When someone presses *Done*, it goes back to the default for the next family.
- **Try it:** this tab can test on the booth camera, or on any photo, without taking a picture.
- **How it works:** it runs in Chrome on the booth computer using Google's MediaPipe models, served by this server, so no internet is needed. Two models are combined: one gives clean outlines and hair, the other makes sure bodies and arms come out solid.
- **Live preview speed:** it runs at about 50–60 fps on a normal laptop. On a slow computer, the preview switches to a lighter model by itself; the photos keep full quality.
- **Best results:** people 1–3 m from the camera, a plain wall behind them, and good light. Things held out at arm's length, flyaway hair, and furniture touching people can still look soft.
- **If it struggles:** switch it off in the admin and the booth goes straight back to normal photos. If the cut-out ever fails on a photo, the guest gets the normal photo instead.

### Settings on the server (`.env`)
`PUBLIC_URL` (the address phones and the booth computer use), `ADMIN_PASSWORD`, `BOOTH_KEY`,
`STAFF_PIN`, optional `HOST_PIN` (Feast Feud) and `SMTP_*` (email). The Docker installer creates
the passwords for you and prints them. Otherwise copy `.env.example` to `.env` and fill it in.

- **Space**, **Enter** or a Bluetooth camera remote also take the picture.
- Photos are saved in `data/photos/` (discarded ones in `data/photos/discarded/`).

---

## 3. Feast Feud

| Screen | Where |
|---|---|
| **Board**: put it on the TV or projector | `http://localhost:3000/feud/board` |
| **Host remote**: phone or laptop | scan the QR code on the home page, or open `http://<server-address>:3000/feud/host` |
| **Editor**: questions, teams, rounds, sounds | `http://localhost:3000/feud/editor` |

### Setting up the TV
Plug the laptop into the TV with HDMI and choose **Extend** (Windows key + P). Open the board, drag the window onto the TV and **click it once**. That turns on the sound and goes full screen. (Browsers only allow sound after a click.) You can open the board on several screens at once; they all stay in sync.

**Casting from a phone:** open the board on a phone turned sideways, tap it once, and cast the screen to the TV (Samsung: Quick Panel → **Smart View**). The board is laid out for a 16:9 TV and also fits a sideways phone. Run the host remote on a different phone or a laptop.

### Sound when the TV has no speaker
- **Easiest:** on the host remote, open **🎉 Fun → Sounds → Sounds play on: This phone**. All the sound effects then come out of the host's phone instead of the TV. You can also choose this in the editor (Teams & rounds → Sound).
- **Samsung phone that's casting the board with Smart View:** the phone can keep the sound while the picture goes to the TV. The exact menus vary between One UI versions:
  - Swipe down the Quick Panel and tap **Media output** (or the **Media** button under the music player), then choose **Phone**.
  - Or, while Smart View is connected, tap the floating Smart View icon (or Smart View in the Quick Panel) → **⋮ / Settings** → set **Sound output** / **Play sound on** to **Phone**.
- **Bluetooth speaker:** pair it to whichever device plays the sound (the casting phone or the host phone), or to the laptop that's driving the TV.

### Running the game (host remote)
You don't need to know the TV show. The dark card at the top of the host remote always says **what to do now** and shows the buttons for it. The TV shows a one-line explanation under the board, so the family can follow along too.

A round goes like this:
1. **Face-off**: read the question. One player from each team answers. Tap their answer if it's on the board, or press **Wrong**. Then tap the team that won; they play the round.
2. **Playing**: tap each answer the team finds. For a miss, type what they said in *What did they say?* (optional) and press **Wrong**. The TV buzzes and shows *"PIZZA" is not an answer!*
3. **3 strikes = steal**: the other team gets one guess. Tap their answer if it's on the board, then **Steal worked**. Otherwise press **Missed**, and the points go to the team that played.
4. **Board cleared**: give the points with one tap. Then **Start round 2**.

Fix anything, any time:
- **Undo** (top bar) takes back the last action.
- **Tap a revealed answer** to flip it back over; its points come off.
- **Change question** (next to the round number) swaps the question without changing the round number.
- **Fix or adjust**: change round points (±1 / ±10, or type a number), remove or add a strike, switch who's playing, reveal the rest, give nobody the points, or skip to the next round.
- **Tap a team's score** to add or take away 1, 5, 10 or 50, or type an exact score.
- **Big screen shows**: *Title & rules*, *Scoreboard* or *The game*. The menu (☰) has sound on/off, Fast Feast, show the winner, and new game.

### Showtime extras (host remote)
- **Question reveal:** each new question starts **hidden** on the TV (the space for it stays empty). Read it out loud and build it up, then press **Reveal the question**: it types itself onto the screen letter by letter. **Hide question again** takes it off. To skip this, turn it off in the editor (Teams & rounds → Questions).
- **Reveal style** (above the answers): *Just flip*, *Flip + 🎉* (flips, then a big NAILED IT!), or *🥁 on #1* (the default: every answer gets the NAILED IT!, and the #1 answer gets a short drumroll first). The #1 answer always gets the gold card: **“GOALIE” is the top answer!** with who found it. The 🥁 button next to the #1 answer drumrolls it whatever style is picked. Picking a team under *Who's answering?* also makes it the playing team.
- **🎉 Fun bar** (always at the bottom of the host remote):
  - **Reactions:** emoji float up the TV. Switch on *Big burst* to fill the screen with a giant one.
  - **Sounds:** drumroll, ba-dum-tss, applause, gobble, boing, crickets, suspense, ta-da, oops, party horn, wrong buzzer, ding.
  - **Effects:** *Survey says…* (drumroll and big text; then reveal the answer), fireworks, confetti cannons, party lights, screen shake, and a spotlight on either team.
  - **Say & time:** put any message across the bottom of the TV or full screen (with ready-made jokes), and start a 5 s–1 min countdown on the TV (e.g. thinking time for a steal).
- **The TV shows:** switch the TV between *The game*, *Title & rules*, *Teams* (a VS intro), *Scoreboard*, *My message* and *Blank*. You can also turn off the help line under the board, or hide the scores for a surprise.
- **Celebrations:** revealed answers flip with a shine and sparks, points fly from the bank to the team, the marquee lights go wild, and wins get fireworks, confetti and falling leaves.

### Fast Feast (bonus round)
Two players answer the same questions against the clock and need **200 points** between them (you can change this in the editor).
1. **Pick the questions**: you choose up to 5, from the set's Fast Feast questions or any main question, in the order you tap them. Each question also has a **Change** link during the round.
2. **Player 1 answers**: send Player 2 out of the room, press **Start timer**, read each question, and tap the matching answer chip. If the answer isn't on the list, type it (it counts as 0). Nothing shows on the TV yet.
3. **Show Player 1**: press the one big button over and over. It shows each answer, then its points. A 0-point answer shows *"PIZZA" is not an answer!*
4. **Player 2's turn**: the TV covers Player 1's answers. If Player 2 repeats an answer (the host remote warns you), press **Already said**. The TV buzzes and shows *"ORANGE" was already said!*
5. **Show Player 2**, then **Celebrate the win** or **Play the result**.

### Customizing (Editor)
- **Questions tab**: create, duplicate, delete and rename question sets. Each question can have up to 8 answers with points (think "out of 100 people surveyed"). Use ↑↓ to reorder; rounds play in this order. A set can have up to 5 Fast Feast questions.
- **Import**: paste questions as plain text, one question per block, answers underneath:
  ```
  Name something Grandpa always says.
  Back in my day 40
  Pull my finger 25
  Ask your mother 20
  ```
  You can also choose a `.json` file exported from the editor. **Export** saves the set as a `.json` file, which is handy for sharing with family or keeping as a backup.
- **Teams & rounds tab**: game title and subtitle, team names and colours, number of rounds, **Normal / Double / Triple** points per round, sound on or off and volume (with buttons to preview each sound), and the Fast Feast goal and timers.
- **Play this set** saves and starts a new game with that set. Scores reset; Undo brings them back.

There are **no built-in questions**. Every set starts empty, so the game is yours. All sounds are generated live in the browser; there are no audio files.

### Optional host PIN
To stop guests' phones from running the game, set `HOST_PIN=1234` (any number) in `.env` and restart.
The host remote and editor then ask for it once per device.

---

## 4. Docker (optional)

### One-file install on a Linux machine
Build `dist/thanksgiving-docker.sh` with `bash tools/make-docker-installer.sh`. It is a single file that contains the whole app. Copy it over and run it:
```
scp dist/thanksgiving-docker.sh you@server:~
ssh you@server
bash thanksgiving-docker.sh
```
It unpacks to `~/thanksgiving-reunion`, picks port 3000 (or the next free port if 3000 is taken), detects the machine's network address for phone links, builds the image, starts it, and prints the addresses. It restarts by itself after a reboot.

- Optional settings for the first run: `HOST_PORT=3005 HOST_PIN=2026 PUBLIC_URL=http://192.168.1.50:3005 bash thanksgiving-docker.sh`
- Later changes: edit `~/thanksgiving-reunion/.env`, then run the script again.
- **Update**: copy over a newer file and run it again. Photos, questions and settings in `data/` and `.env` are kept.
- `bash thanksgiving-docker.sh stop` stops it, and `bash thanksgiving-docker.sh logs` shows the logs.
- To rebuild the file after changing the code (on Windows, run this in Git Bash): `bash tools/make-docker-installer.sh`

### Camera when the server is on another computer
Chrome only allows the camera on `localhost` or `https`. Through an https address (e.g. a Cloudflare Tunnel) that's fine. On a plain `http://` network address, **Start-Booth.bat** tells Chrome to trust that one address. Either way, open the booth with Start-Booth.bat from the admin's booth computer download.

### Plain compose
See [Quick start A](#a-docker-linux-server-mac-or-windows-with-docker-desktop): `cp .env.example .env`, edit it, then `docker compose up -d --build`.

---

## Troubleshooting

- **"Camera not available"**: allow the camera in the browser (the camera icon in the address bar), close other apps using the webcam (Zoom, Teams, Camera), and make sure the address is `localhost`.
- **Phones can't open the QR link**: the phone must be on the same Wi-Fi network (not mobile data or a guest network). Check the address on the home page.
- **No sound on the TV**: click the board once, check the laptop's volume and output device, and check *Sound* in the editor or host menu.
- **Print is the wrong size or has margins**: set the printer's default paper to 4×6 and borderless in Windows printer preferences, then use `Start-Booth.bat`.
- **"Port 3000 is already in use"**: if it says the server is *already running*, just open `http://localhost:3000`. Otherwise another program (or the Docker container) has port 3000; stop it, or use another port and use that number in every address (and in `Start-Booth.bat`):
  ```powershell
  $env:PORT = "3001"; npm start
  ```
  On Linux/macOS: `PORT=3001 npm start`. With Docker, change the left number in `ports:` in `docker-compose.yml` (e.g. `"3001:3000"`).
- **Starting over**: stop the server and delete the files in `data/` (photos are in `data/photos/`; copy them first!).

## Files

```
server.js           web server (Feast Feud API + live sync, mounts the booth backend)
booth-server.js     booth backend: admin API, print queue, print agent,
                    pairing, staff PIN, paper, messages, email (+ store.js, mail.js, galleries.js)
feud-engine.js      game rules (reveal, strikes, steal, multipliers, fast money)
feud-default.js     the empty starting question set
public/booth/       booth screen, staff panel, 300 DPI print layout
public/remote-admin booth admin panel
public/feud/        board, host remote, editor, WebAudio sounds
public/shared/      autumn colours, fonts, maple-leaf artwork
booth-pc/           booth computer files: Start-Booth.bat, print agent
data/               created on first run: settings, question sets, photos (not in git)
.env.example        all settings, copy to .env
tools/              builds the one-file Docker installer
```

## License

[MIT](LICENSE). Free to use, change and share.

The background-removal models in `public/booth/bg/models/` are Google's MediaPipe selfie
segmentation models, distributed under the Apache License 2.0.
