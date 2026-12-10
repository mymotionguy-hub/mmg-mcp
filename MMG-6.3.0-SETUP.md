# MMG Studio / MCP 6.3.0 — two-repository handoff

## What changed

- Studio production no longer builds native installers from its checked-in vendor snapshot. It discovers the latest stable native release from `mymotionguy-hub/mmg-mcp`, checks the release manifest and GitHub SHA-256 asset digests, caches verified installers, and serves the selected platform package to authenticated employees using the existing download URLs.
- The MCP repo owns the native installer build, Adobe panel, local agent, tool definitions, folder permissions and release workflow. The hardened connection and local bridge from the uploaded Studio vendor snapshot have been moved into the MCP repo. The Adobe tool sources are preserved except for the new file-related tools and guarded Premiere import.
- Existing devices advertise tools dynamically. New `ae_` tools are exposed only to the AE device, `pr_` only to Premiere, and `fs_` to both. New namespaces or breaking transport changes may need a gateway change. The tool list is refreshed when the agent restarts after an update; reconnect Claude if it caches the old list.
- Folder tools: `fs_list_roots`, `fs_list_directory`, `fs_search_files`, `fs_read_file`, `fs_import_asset`. Read-only file access to selected folders; no filesystem write/delete tools. Import edits the Adobe project, not source media. Text/CSV/JSON/subtitles and small common images are supported; PDFs, office docs and video analysis through these new tools are not included. Standalone footage tools remain in the source, but `ft_` tools are not exposed to the Studio gateway. Premiere direct import requires individual approved asset files in Studio mode.
- Folder grants live outside the installed panel, are app-specific, and are reread on each operation. Disconnect/new pairing clears grants. Selection is via the local panel, not a remote tool. Hidden/sensitive paths, traversal, symbolic links, arbitrary imports, and oversized reads are rejected. File contents may travel through Studio to Claude. This is not an OS sandbox for Adobe expressions, existing project contents, or other tools. Do not grant broad folders containing confidential material; revocation cannot recall data already sent. Live multiuser and filesystem race hardening remain to be validated before company-wide use.
- The panel checks for updates every five minutes and provides a Get update button. It opens the Studio download page. Employees close Adobe and run the native GUI installer; silent install or automated post-install rollback is not implemented. Pairing data is retained by the existing native installers. The gateway can be pinned to a previous published release using `MMG_MCP_RELEASE_TAG` (restart required). Windows installer retains the existing staging/restore logic; the macOS package is not a transactional rollback mechanism.
- No chat panel, Claude API integration, or Anthropic API key is needed.

## 1. First test locally (Mac mini)

Extract both ZIPs side by side, resulting in `mmg-mcp-main` and `mmg-mcp-studio-main`. Keep your real existing `.env` and repositories backed up; do not copy secrets into Git.

Prerequisites from the existing project: Node 22, npm, PostgreSQL command-line tools (`initdb`, `pg_ctl`) on PATH, macOS installer tools, and the existing native installer build prerequisites including NSIS (`makensis`) if preparing Windows on Mac. Internet access is needed for npm dependencies, pinned runtime/media binaries and Adobe CEP signing tool. Existing `native/build.mjs` uses the uploaded project's pinned binary versions/checksums; their availability and production signing need live verification.

```bash
cd mmg-mcp-main/server
npm ci
npm test
cd ../../mmg-mcp-studio-main
npm ci
MMG_MCP_SOURCE=../mmg-mcp-main npm run dev
```

`npm run dev` starts an isolated PostgreSQL demo at `http://127.0.0.1:8080`. It builds local native installers from the neighboring MCP repo (not GitHub), and does not use your production database. If you need only the Mac build, use the existing `native/build.mjs mac-arm64` command with `MMG_MCP_SOURCE` and appropriate origin. The local loopback site cannot be reached by Claude's cloud custom connector. To test the connector, use an HTTPS domain or your existing ngrok tunnel and the separate setup below.

### HTTPS/ngrok development test

Use your existing PostgreSQL database and setup, but preferably a disposable test database/account. Open ngrok for port 8080 and substitute the actual HTTPS origin in the following example. In Studio `.env`:

```env
DATABASE_URL=postgresql://localhost:5432/your_test_database
MMG_DEMO=1
MMG_PUBLIC_ORIGIN=https://YOUR-NGROK-DOMAIN
MMG_INSTALLER_ORIGIN=https://YOUR-NGROK-DOMAIN
MMG_INSTALLER_SOURCE=local
```

If the database has not already been initialized, run `npm run setup -- company.example https://YOUR-NGROK-DOMAIN` after creating it. Build the development installer with the same origin:

```bash
MMG_MCP_SOURCE=../mmg-mcp-main MMG_INSTALLER_ORIGIN=https://YOUR-NGROK-DOMAIN node native/build.mjs mac-arm64
npm start
```

Download the package from the website while signed in. Close Adobe before running it; reopen After Effects or Premiere, open Window > Extensions > MMG MCP, and connect to the website. Use the existing connector URL and supported auth in Claude. The site must be configured for external HTTPS access. `MMG_INSTALLER_SOURCE=local` is for this development test only; never leave it set for automatic production GitHub distribution.

### Folder test

1. Select **Add project folder** in the panel, and approve a folder containing dummy files. Select a folder separately in the other Adobe app if desired.
2. In Claude, ask: `List my authorized project folders and find all PNG logos in the selected folder.`
3. Ask: `Read brief.txt from that project folder.`
4. Ask: `Import logo.png into my connected Adobe application.`
5. Ask for a file outside the selected folder. It should fail. Revoke the selected folder and repeat step 2; the removed folder should not be accessible. Test a second employee/device with a different project folder.

## 2. Deploy the GitHub release architecture (one-time)

Commit the supplied source changes into their corresponding repositories after reviewing diffs. Do not copy one repository into the other. Keep hidden `.github` directory when copying the MCP files. No GitHub pushes were performed by the assistant.

The release pipeline `.github/workflows/release.yml` runs tests on main and tests/builds/publishes on a version tag. It expects dedicated, trusted self-hosted runners labeled `mmg-release` for macOS ARM64, macOS X64, and Windows X64. On each build runner install Node, the OS signing and packaging tools, and appropriate signing certificates. Keep these runners restricted to trusted maintainers; never execute untrusted pull-request code on them. Configure the protected `mmg-release` environment in GitHub:

- Variable `MMG_INSTALLER_ORIGIN`: your permanent Studio HTTPS origin. Must match the deployed site exactly because signed settings are embedded in native packages.
- Variable `MMG_CEP_CERT`: path to the protected CEP signing certificate on the build runner, and secret `MMG_CEP_PASSWORD`.
- macOS variables `MMG_APPLE_APPLICATION_IDENTITY`, `MMG_APPLE_INSTALLER_IDENTITY`, `MMG_NOTARY_PROFILE`: installed identities and notarytool keychain profile.
- Windows variable `MMG_WINDOWS_CERT_SHA1`: installed Authenticode certificate thumbprint; Windows SDK `signtool`, NSIS `makensis` installed. Optional native tool paths may be set on the runners as documented in the original Studio project.

These signing prerequisites are required before publishing production native packages. Do not put certificates or keys in the repository. If the repository is private, configure a read-only GitHub fine-grained token with Contents permission for the MCP repo as `MMG_GITHUB_TOKEN` in Studio `.env`. The server does not send it to users or the release CDN. Public repositories normally do not require it (subject to API limits).

The new MCP version is **6.3.0**, intentionally above the earlier Studio installer package versions. From the MCP repository after reviewing and committing changes:

```bash
git tag v6.3.0
git push origin main
git push origin v6.3.0
```

The workflow builds all three production installers, collects a matching `manifest.json`, and publishes the tag as the stable GitHub release. A release is not usable by the Studio gateway until all three native assets and the matching manifest are present with GitHub digests. The workflow is supplied but has not run on GitHub.

Set these Studio environment variables and deploy the new Studio backend once:

```env
MMG_PUBLIC_ORIGIN=https://YOUR-PERMANENT-STUDIO-DOMAIN
MMG_INSTALLER_SOURCE=github
NODE_ENV=production
# MMG_GITHUB_TOKEN=...   # only needed if private or rate-limited
```

Keep your existing database/auth/email settings. With the release available, the existing download page shows the newest compatible platform installers. A package that was already downloaded remains that version; users get the new version on their next download or through the update notification. Studio checks metadata on demand with a 60-second cache; the panel checks every five minutes. If GitHub is temporarily unavailable after a valid release has been discovered, cached in-process metadata and verified local package bytes can still be used where available. No persistent offline catalogue guarantee after server restart.

## 3. Future releases (MCP repo only)

Edit the MCP repo, use the appropriate tool name prefix, bump versions consistently (server/package.json, server/package-lock.json, server/src/index.ts, panel/js/main.js, panel/CSXS/manifest.xml), run tests, commit, then tag and push e.g. `v6.4.0`. Update the release origin only if the website domain changes. Never overwrite an existing published version. GitHub Actions publishes the new native packages. Studio automatically uses the latest stable release without a Studio source edit or redeploy for compatible tools. A main-branch push alone does not release code.

## Verification performed

See the accompanying test report. The test suite uses mocked GitHub responses and local filesystem fixtures; these are not signed native packages. No live Adobe host, real GitHub Actions publication, native production signing, full PostgreSQL integration test, or full TypeScript dependency build was available in the sandbox. `npm ci --offline` failed because the required npm packages were not cached. Run the full tests on your workstation and verify the native builds, permissions, connector and release flow before production deployment.
