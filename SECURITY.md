# Security Policy

Workflow Radar is a local-first tool. By default, workflow cases, SQLite data, settings, and backups live on the user's machine.

## Do Not Commit

Do not commit these files or values:

- `.env` files
- `SECRETS_KEY`
- API keys or OAuth secrets
- SQLite databases
- backup folders
- real interview notes
- customer, company, clinic, or organization workflow data

The repository `.gitignore` excludes common local runtime files, but users are still responsible for reviewing changes before committing.

## Public Deployment

This MVP is designed for local use. If you deploy it to a public URL, add authentication, authorization, rate limiting, and production secret management first.

## Reporting

For classroom or internal training use, report issues through the repository issue tracker or directly to the maintainer.

