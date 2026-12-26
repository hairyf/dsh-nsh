$ErrorActionPreference = "Stop"

Write-Host "==> 1/5 Rust workspace strict check & tests"
$env:RUSTFLAGS = "-D warnings"
cargo check --workspace --all-targets --offline
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
cargo test --workspace --offline
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Remove-Item Env:RUSTFLAGS -ErrorAction SilentlyContinue

Write-Host "==> 2/5 NSH TypeScript check (single root nsh.json)"
nsh check . --offline
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> 3/5 Bun and NSH tests (headless + TUI target)"
bun run test
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> 4/5 NSH production bytecode builds"
nsh build client/app/app.tsx -o dist/app
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
nsh build client/tui/app.tsx -o dist/tui
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> 5/5 Oxlint static check"
.\node_modules\.bin\oxlint.cmd client plugins/adapt
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "ALL CHECKS PASSED."
