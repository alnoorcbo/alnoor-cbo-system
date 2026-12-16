# Sets up the HOSTED database (Supabase): applies the tables and optionally creates the first officer.
# The connection string is typed hidden and is NOT saved on this computer.
$ErrorActionPreference = 'Continue'
Set-Location (Split-Path -Parent $PSScriptRoot)
Write-Host 'Paste the Supabase "Session pooler" connection string, with [YOUR-PASSWORD] replaced by your database password.'
$s = Read-Host 'Connection string' -AsSecureString
$env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
$env:DATABASE_SSL = 'require'
node src/migrate.js
if ($LASTEXITCODE -ne 0) { Remove-Item Env:DATABASE_URL, Env:DATABASE_SSL; throw 'Could not set up the hosted database. Check the string and password (special characters in the password must be URL-encoded; a letters-and-digits password avoids this).' }
$ans = Read-Host 'Create the first officer (Chairperson) account in the hosted database now? (y/n)'
if ($ans -eq 'y') {
  $u = Read-Host 'Officer username (letters/digits)'
  $e = Read-Host 'Email'
  $f = Read-Host 'First name'
  $l = Read-Host 'Last name'
  $p = Read-Host 'Phone'
  $apw = Read-Host 'Password (12-128 characters; a long phrase is fine)' -AsSecureString
  $aplain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($apw))
  node scripts/create-admin.js $u $e $aplain $f $l $p Chairperson
}
Remove-Item Env:DATABASE_URL, Env:DATABASE_SSL
Write-Host 'Done. The connection string was not saved.'
