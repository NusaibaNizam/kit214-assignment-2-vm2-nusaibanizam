# Room Service (VM2)

The Room Service for the KIT514 room booking platform. When someone enters a booked room, this server checks they are allowed in, then runs that room's shared whiteboard, chat, and **The Chase**, my custom multiplayer game.

## Endpoints

| Endpoint | What it does |
|---|---|
| `POST /access` | Lets a user into a room only if they host or are invited to the booking **and** the booking hasn't ended. `401` bad token, `403` not invited or booking over |
| `GET /canvas?bookingId=` | All whiteboard elements for the booking |
| `POST /canvas` | Saves a whiteboard element |
| `GET /chat?bookingId=` | Chat messages in the order they were sent |
| `POST /chat` | Sends a message. The sender's name comes from the token, so nobody can post as someone else |
| `GET /buttons` | The game controls this player needs right now |
| `GET /custom?bookingId=` | This player's view of the game, as HTML |
| `POST /input` | A button press, arrow key or click |
| `GET /info` | Owner details used when registering the VM |

Every request is checked against the Management API (VM3): VM2 sends the user's JWT to VM3's `GET /verify` and caches the answer for 60 seconds.

## Live rooms (web sockets)

Connect to `wss://<vm2-host>:<port>/ws/room?token=<JWT>` . Messages look like `{ "type": "...", "payload": { ... } }` .

| You send | Everyone in the room receives |
|---|---|
| `join_room` | the current canvas and chat |
| `draw_element` | `canvas:updated` |
| `chat_message` | `chat:received` |

Only the host and invited users can join, and only while the booking is running. Everything is saved to MySQL, so a room looks the same after a server restart.

## The Chase (custom room)

A hidden-map chase for 2 or 3 players, based on Avatar: The Last Airbender.

* **Aang** searches for Appa, **Zuko** hunts Aang, and **Azula** hunts Zuko. Aang and Zuko are needed; Azula is optional.
* The map is a hidden 5x5 grid of scenery. Each player sees only a 3x3 window around themselves, with the corner squares faded because they are two steps away.
* **Clues:**
  + which kind of scenery your target was last seen near
  + whether your last move made you **warmer** or **colder**
  + a warning when your hunter is one step away
* **Appa** flies to a new square every 3 rounds, and also when Zuko or Azula startle him ("a huge shadow sweeps over you...").
* **Winning:** a hunter wins as soon as they share a square with their target, even if the target walks into them. If Appa lands on Aang, Aang wins. If Aang and Azula meet, Aang is warned to hide and the chase goes on. After 15 rounds the trail goes cold.
* **Fair play:**
  + The server decides everything and sends each player only their own view.
  + People watching never see the map until the chase ends, then everyone sees it revealed.
  + Moving out of turn or into a cliff shows a message in the game instead of failing the request.
* **Controls:** `GET /buttons` changes with the game. You see Join buttons in the lobby, Start and Leave once you've joined, the directions while you're playing, and Play again at the end. The arrow keys work too.
* **Saving:** one row per booking in `custom_games`. Inputs for a booking are handled one at a time, so two quick presses can't overwrite each other.
* **For demos:** after every move, the server console prints the whole board as a table.

## VM configuration

* **Node.js 22** (installed from NodeSource)
* **HTTPS:** the self-signed certificate from Tutorial 4
  + key: `/etc/ssl/private/apache-selfsigned.key`
  + certificate: `/etc/ssl/certs/apache-selfsigned.crt`
  + so the app user can read the key: `sudo chown -R kit214 /etc/ssl/private/`
* **Port 3389**, the port Azure Labs forwards. HTTPS and web sockets share this one port.
* VM3 also uses a self-signed certificate, so certificate checking is turned off **only** for calls to VM3 (`lib/management.js`), not for anything else.

### Database

Create a database and a user that can only read and write data (these names are examples; use the same ones in `.env` ):

```sql
CREATE DATABASE room_service;
CREATE USER 'room_service_user'@'localhost' IDENTIFIED BY 'choose-a-password';
GRANT SELECT, INSERT, UPDATE, DELETE ON room_service.* TO 'room_service_user'@'localhost';
```

Create the tables as root: `sudo mysql room_service < schema.sql`

### `.env` (not committed)

| Key | Value |
|---|---|
| `DB_HOST` | `localhost` |
| `DB_USER` , `DB_PASSWORD` , `DB_NAME` | the database user above |
| `MANAGEMENT_URL` | Management API URL (VM3), e.g. `https://<vm3-host>:<port>` |

## Run

```bash
npm install
node index.js     # or: node --watch index.js while developing
```

## Security

* HTTPS on every endpoint
* Every request's JWT is checked with the Management API
* Parameterised SQL queries only
* A database user without create or drop rights
* Secrets kept in `.env`, which is gitignored
* Usernames are escaped before going into the game HTML
* Errors return clear JSON messages with the right status codes

## Credits and Generative AI

References are listed in the **VM3 repository README**.

Claude (Anthropic) assisted with planning, debugging, finding libraries and APIs, and suggesting example code.
