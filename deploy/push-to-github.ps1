# Publishes the project to YOUR organisation's private GitHub repository (never includes .env or node_modules).
$ErrorActionPreference = 'Continue'
Set-Location (Split-Path -Parent $PSScriptRoot)
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'Git is not installed. Install it from https://git-scm.com/download/win and run this again.' }
$repo = Read-Host 'Repository URL (e.g. https://github.com/YOUR-ORG/alnoor-cbo.git)'
if (-not (Test-Path .git)) { git init -b main | Out-Null }
if (-not (git config user.email)) { git config user.email (Read-Host 'Your email for commits'); git config user.name (Read-Host 'Your name for commits') }
git add -A
$bad = git ls-files | Select-String -Pattern '(^|/)\.env' 
if ($bad) { git rm -r --cached -q . ; throw 'Refusing to publish: an .env file would be included.' }
git commit -m 'Al-Noor CBO update' | Out-Null
if (-not (git remote)) { git remote add origin $repo } else { git remote set-url origin $repo }
git push -u origin main
if ($LASTEXITCODE -eq 0) { Write-Host 'Published.' } else { Write-Host 'Push failed. A browser sign-in window may need to be completed, or the repository URL is wrong.' }
