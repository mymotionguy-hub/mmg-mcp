# MMG MCP

Lets Claude edit After Effects and Premiere Pro projects for the My Motion Guy team, and sort raw footage.

Status: 108 registered tools across After Effects, Premiere Pro, footage analysis and approved filesystem access. See `docs/TOOLS.md`. Team instructions: `docs/TEAM-GUIDE.md`.

## Install (needs Node.js 20+ from nodejs.org)
- Windows: in this folder run `powershell -ExecutionPolicy Bypass -File install.ps1`
- Mac: in this folder run `bash install.sh`

The installer prints the exact lines to add to Claude. Then restart After Effects and open Window > Extensions > MMG MCP.

## Developer test (no After Effects needed)
`cd server && npm test`

## Make a zip for the team
`node scripts/package.mjs` (creates `release/mmg-mcp-<version>.zip` from what is committed)

## Advanced After Effects upgrade (6.4.0)

See [UPGRADE-6.4.0.md](UPGRADE-6.4.0.md) for new tools, local approval safety, testing and release instructions.

## Combined Premiere Pro upgrade (6.5.0 candidate)

See [UPGRADE-6.5.0.md](UPGRADE-6.5.0.md) for the 36 new tools, local transcription setup, limitations and live-test checklist.
