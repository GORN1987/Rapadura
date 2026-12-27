# Rapadura

- `client/`: React app
- `server/`: Express API and MCP server (see [server/README.md](server/README.md))

## Run with Docker

1. Copy `.env.example` to `.env` and fill in the empty values.
2. Start everything:

   ```
   docker compose up -d --build
   ```

3. Open http://localhost:3001 and sign in with `ADMIN_USER` / `ADMIN_PASS` from `.env`. The first
   sign-in creates the root admin and gives you a temporary password to replace.
4. Optional, once: add the standard CRM modules (Accounts, Contacts, Leads...):

   ```
   docker compose exec server npm run package:install
   ```

The containers run the code in this folder, so saved or pulled changes show up by themselves: the
server restarts and the page reloads. Only when `package.json` or a `Dockerfile` changes, rebuild:

```
docker compose up -d --build -V
```

`-V` renews the installed packages; the database and uploaded files are kept.

| Command | What it does |
| --- | --- |
| `docker compose logs -f server` | Follows the API logs. |
| `docker compose down` | Stops everything and keeps the data. |
| `docker compose down -v` | Stops everything and **deletes the database and uploaded files**. |

**AI email search:** to use Ollama running on your computer, set its address in the AI settings to
`http://host.docker.internal:11434` (inside a container, `localhost` is the container itself).

## Languages

The app comes in English, Spanish and Portuguese.

- **System language:** set by an admin in Admin › Languages & Captions. It applies to everyone who
  hasn't chosen a language, and to the login screen.
- **Your language:** chosen in the Preferences tab of your profile; it overrides the system language.
- **Captions:** admins can change any text per language in Admin › Languages & Captions: module and
  field names, list options, tab titles and screen texts.

In the code, wrap every text people see in `t('English text')` and add its translation to
`server/i18n/locales/es.json` and `pt.json`. `npm test` in `server/` lists the texts without one.
