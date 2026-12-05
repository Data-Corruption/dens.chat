#Requires -Version 5.1
<#
Den e2e on Windows: an instance joins a den through Caddy, chats, sends a
photo, stays connected across a den restart, and calls the owner through
the den's media ports, over UDP and over TCP alone; the two start a private
DM; the member recovers their account on a fresh instance and signs the old
one out; then a ban shuts them out, and an owner invite from the den's
machine hands the den on. Every end runs on one machine.

Instance main hosts the den. Caddy runs as a Windows service (it supports
the Service Control Manager natively) and serves https://den.test with its
internal certificate authority, which the harness trusts in the machine
store; den.test points at loopback in the hosts file. Instance second joins
with an invite from the owner, the two chat, then main's service restarts;
second must reconnect and see the whole history. The two then call each
other in a voice channel, a test binary built here with Pion standing in for
each one's browser, and each must hear the other: over UDP, and with the
member's side over TCP alone; this runs Pion under main's restricted service
SID. The member's call must ride out Caddy restarting, and then second's
service restarting, the den holding it while the member is away and the
member taking it back on the same connection. A staff mute must silence the
member, and a staff disconnect end their call. The member shares their
screen, which the owner watches, and a voice channel's new bitrate reaches
the call in progress. The member sends a phone photo with GPS data, which
must reach the owner without it, a phone video, which must arrive stripped
with its preview and play from any byte, and an iPhone HEIC, which must
arrive as a JPEG. The owner's retention period must reach the member and
outlive the restart, as the owner's status must. At their limit, the member swaps a file for a smaller
one and deletes another. A HEIC sent smaller must arrive as a copy at
1920x2560, and another switched to full size, full size, and a video over a
lowered limit as an AV1 copy that fits, with its preview. The member's cache
keeps what they viewed across both restarts, and drops what went. The owner
and the member write in a DM at the same moment, neither typing a digit, and
compare codes, which asks nothing of the den; it carries text, a
photo, a photo's and a video's smaller copies and a video the den stores
only sealed. The owner shares a checklist with the member, and the two tick
different boxes at the same moment, all of which must stay. Instance fresh
stands in for the member's new machine: it signs in by the den's address
with a recovery code, whose new password must sign second out at once, and
reads the DM only once the member types their DM seal. The new password
alone doesn't sign second in again: fresh approves it, the two comparing
digits, and hands it the seal, with which it reads the DM. Signed out once
more from fresh's device list, second signs in again the same way, with the
digits typed into fresh first, which must go on showing its own. The owner
then bans the member, whose connections must close at once and who can't
join again under the same name. Last, main makes an owner invite with dens
den owner-invite, and whoever redeems it, on instance second under a new
name, must own the den, with the owner before them a moderator. The photo is
scripts\test\gps-photo.jpg, next to this script, and the video and HEIC are
in internal\media\ffmpeg\testdata.

It installs real services and changes the machine's certificate store and
hosts file, and undoes all of it at the end. It refuses to run where Dens
is installed. It builds the voice probe with the Go on PATH. From an
elevated PowerShell:
  bash scripts/test/fixture-releases.sh out/windows-e2e windows-amd64
  bash scripts/vendor.sh caddy-windows    # prints caddy-windows=ZIP
  powershell -ExecutionPolicy Bypass -File scripts\test-den-e2e.ps1 -ReleaseDir out\windows-e2e -CaddyZip ZIP

-ClientPort, -SecondClientPort and -FreshClientPort move the instances'
client ports off 8484, 18484 and 18486 where those are taken, and
-HttpsPort and -HttpPort move Caddy's off 18443 and 18080.
-KeepOnFailure leaves a failed setup in place for inspection.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ReleaseDir,
    [Parameter(Mandatory = $true)][string]$CaddyZip,
    [int]$ClientPort = 8484,
    [int]$SecondClientPort = 18484,
    [int]$FreshClientPort = 18486,
    [int]$HttpsPort = 18443,
    [int]$HttpPort = 18080,
    [switch]$KeepOnFailure
)

# Strict mode throws, where parsing finds nothing and CI is the first real
# run, on a property a ConvertFrom-Json object lacks, as a Go field left out
# while empty, on a property of $null, and on @()[0]: read an optional field
# through .PSObject.Properties["name"], and check .Count before [0].
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Add-Type -AssemblyName System.Net.Http

$BinaryDir = Join-Path $env:ProgramFiles "Dens"
$Dens = Join-Path $BinaryDir "dens.exe"
$DataRoot = Join-Path $env:ProgramData "Dens"
$RunId = [Guid]::NewGuid().ToString("N").Substring(0, 8)
$Work = Join-Path $env:ProgramData "dens-den-e2e-$RunId"
$CaddyService = "dens-e2e-caddy"
$HostsFile = Join-Path $env:SystemRoot "System32\drivers\etc\hosts"
$DenURL = "https://den.test:$HttpsPort"
$script:CurrentStep = "setup"
$script:HostsBackup = $null
$script:CertThumbprint = $null

function Step([string]$Name) {
    $script:CurrentStep = $Name
    Write-Host ""
    Write-Host "== $Name"
}

function Fail([string]$Message) {
    throw "FAIL ($script:CurrentStep): $Message"
}

function Invoke-Native {
    param([string]$FilePath, [string[]]$Arguments, [switch]$AllowFailure)
    $saved = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        $output = & $FilePath @Arguments 2>&1
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $saved
    }
    $text = (@($output) | ForEach-Object { "$_" }) -join "`n"
    if ($text) { Write-Host $text }
    if ($code -ne 0 -and -not $AllowFailure) {
        Fail "$(Split-Path -Leaf $FilePath) $($Arguments -join ' ') exited with $code"
    }
    return [pscustomobject]@{ Code = $code; Output = $text }
}

# Invoke-Installer installs the fixture release, which is unsigned.
function Invoke-Installer {
    param([string[]]$Arguments)
    $url = ([Uri]($Release.TrimEnd("\") + "\")).AbsoluteUri
    Invoke-Native -FilePath "powershell.exe" -Arguments (@("-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
            "-File", (Join-Path $Release "install.ps1"), "-ReleaseUrl", $url, "-SkipVerify") + $Arguments) | Out-Null
}

# A paired browser for one instance: its session and origin.
function New-Browser([string]$Instance, [int]$Port) {
    $origin = "http://127.0.0.1:$Port"
    $session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
    $url = (Invoke-Native -FilePath $Dens -Arguments @("open", "--print", "--instance", $Instance)).Output.Trim()
    $browser = [pscustomobject]@{ Origin = $origin; Session = $session }
    Invoke-Api $browser POST "/api/pair" @{ token = ($url -split "#token=")[-1] } | Out-Null
    # The install's answer about linking goes with its first password, as
    # the page sends it.
    Invoke-Api $browser POST "/api/password" @{ password = "local password"; linking = $true } | Out-Null
    return $browser
}

function Invoke-Api {
    param($Browser, [string]$Method, [string]$Path, $Body = $null)
    $request = @{
        Uri             = "$($Browser.Origin)$Path"
        Method          = $Method
        WebSession      = $Browser.Session
        UseBasicParsing = $true
        Headers         = @{ Origin = $Browser.Origin }
        TimeoutSec      = 60
    }
    if ($null -ne $Body) {
        $request.Body = ($Body | ConvertTo-Json -Compress)
        $request.ContentType = "application/json"
    }
    try {
        $resp = Invoke-WebRequest @request
    } catch {
        $detail = $_.Exception.Message
        if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $detail = $_.ErrorDetails.Message }
        Fail "$Method $Path failed: $detail"
    }
    if ($resp.Content) { return $resp.Content | ConvertFrom-Json }
    return $null
}

# Wait-Out waits until the instance's only den has closed it out, as
# revoked or removed, and returns the reason it gives and how long it took.
function Wait-Out($Browser, [string]$State, [datetime]$Started) {
    while (((Get-Date) - $Started).TotalSeconds -lt 10) {
        $den = @((Invoke-Api $Browser GET "/api/dens").dens)[0]
        if ($den.state -eq $State) {
            return [pscustomobject]@{ Reason = $den.error; Took = [int]((Get-Date) - $Started).TotalMilliseconds }
        }
        Start-Sleep -Milliseconds 100
    }
    Write-Host ((Invoke-Api $Browser GET "/api/dens") | ConvertTo-Json -Depth 5)
    Fail "the den never closed $($Browser.Origin) out as $State"
}

# Invoke-Refused makes a request that must fail, and returns why.
function Invoke-Refused($Browser, [string]$Path, $Body, [string]$Method = "POST") {
    try {
        Invoke-WebRequest -Uri "$($Browser.Origin)$Path" -Method $Method -WebSession $Browser.Session -UseBasicParsing `
            -Headers @{ Origin = $Browser.Origin } -ContentType "application/json" -Body ($Body | ConvertTo-Json -Compress) `
            -TimeoutSec 60 | Out-Null
    } catch {
        return "$($_.ErrorDetails.Message)"
    }
    Fail "$Method $Path was accepted"
}

# Wait-Connected waits until the instance's only den is connected with a
# state newer than $After (ms), and returns when it connected.
function Wait-Connected($Browser, [long]$After) {
    $deadline = (Get-Date).AddSeconds(90)
    while ((Get-Date) -lt $deadline) {
        $view = Invoke-Api $Browser GET "/api/dens"
        $dens = @($view.dens)
        if ($dens.Count -eq 1 -and $dens[0].state -eq "connected" -and [long]$dens[0].since -gt $After) {
            return [long]$dens[0].since
        }
        Start-Sleep -Milliseconds 500
    }
    Write-Host ((Invoke-Api $Browser GET "/api/dens") | ConvertTo-Json -Depth 5)
    Fail "the den didn't connect"
}

# Wait-Link waits until a den's link reads State on the instance: on, off,
# or key where it holds no DM seal for the den.
function Wait-Link($Browser, [string]$DenID, [string]$State) {
    $link = ""
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        $den = @((Invoke-Api $Browser GET "/api/dens").dens) | Where-Object { $_.den_id -eq $DenID } | Select-Object -First 1
        $link = if ($den -and $den.PSObject.Properties["link"]) { [string]$den.link } else { "" }
        if ($link -eq $State) { return }
        Start-Sleep -Milliseconds 500
    }
    Fail "the den's link reads '$link', not '$State'"
}

# Send-Tick ticks task N of a message, whose text is "item N", and returns
# the request still in flight, so ticks from two instances can land at once.
function Send-Tick($Browser, [string]$DenID, [string]$Message, [int]$N) {
    $handler = New-Object System.Net.Http.HttpClientHandler
    $handler.CookieContainer = $Browser.Session.Cookies
    $client = New-Object System.Net.Http.HttpClient($handler)
    $client.DefaultRequestHeaders.Add("Origin", $Browser.Origin)
    $body = @{ checked = $true; text = "item $N" } | ConvertTo-Json -Compress
    $content = New-Object System.Net.Http.StringContent($body, [Text.Encoding]::UTF8, "application/json")
    return $client.PostAsync("$($Browser.Origin)/api/dens/$DenID/messages/$Message/tasks/$N", $content)
}

# Read-Shared returns a file's bytes while the service holds it open for
# writing, as it does its database. File.ReadAllBytes shares the file only
# with readers, which Windows refuses then.
function Read-Shared([string]$Path) {
    $stream = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete)
    try {
        $buffer = New-Object IO.MemoryStream
        $stream.CopyTo($buffer)
        return , $buffer.ToArray()
    } finally {
        $stream.Dispose()
    }
}

# Wait-Value polls $Get until it returns something, and returns that.
function Wait-Value([scriptblock]$Get, [string]$What) {
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        $value = & $Get
        if ($value) { return $value }
        Start-Sleep -Milliseconds 250
    }
    Fail "timed out waiting for $What"
}

# Wait-Identity waits until an instance's Dens has published its member's
# identity and kept another member's. Until then the member's
# record leaves identity out, and strict mode refuses a property that
# isn't there.
function Wait-Identity($Browser, [string]$DenID, [string]$Member) {
    Wait-Value {
        $state = Invoke-Api $Browser GET "/api/dens/$DenID/state"
        if ($state.me.PSObject.Properties["identity"] -and $state.identities.PSObject.Properties[$Member]) { $true }
    } "member $Member's identity kept" | Out-Null
}

# Send-Async sends a message and returns the request still in flight, so
# messages from two instances can go at once.
function Send-Async($Browser, [string]$DenID, [string]$Channel, [string]$Text) {
    $handler = New-Object System.Net.Http.HttpClientHandler
    $handler.CookieContainer = $Browser.Session.Cookies
    $client = New-Object System.Net.Http.HttpClient($handler)
    $client.DefaultRequestHeaders.Add("Origin", $Browser.Origin)
    $body = @{ nonce = New-Nonce; text = $Text } | ConvertTo-Json -Compress
    $content = New-Object System.Net.Http.StringContent($body, [Text.Encoding]::UTF8, "application/json")
    return $client.PostAsync("$($Browser.Origin)/api/dens/$DenID/channels/$Channel/messages", $content)
}

# Get-Requests returns the sign-ins an instance shows for a den: those
# waiting for its approval, and those it approved. The den's status leaves
# requests out when there are none.
function Get-Requests($Browser, [string]$DenID) {
    $den = @((Invoke-Api $Browser GET "/api/dens").dens) | Where-Object { $_.den_id -eq $DenID }
    if ($den -and $den.PSObject.Properties["requests"]) { return @($den.requests) }
}

# Approve-SignIn signs one of the member's instances in with the password,
# approved from another: each shows digits, which the harness types into
# the other, as the member would; first into the old instance with
# -OldFirst, which must still show its own digits once it approved.
function Approve-SignIn($New, $Old, [string]$DenID, [string]$Password, [switch]$OldFirst) {
    $signIn = Invoke-Api $New POST "/api/dens/signin" @{ den = $DenURL; username = "bob"; password = $Password }
    if (-not $signIn.PSObject.Properties["pending"] -or $signIn.pending.stage -ne "waiting") { Fail "the password alone signed the device in" }
    $id = $signIn.pending.id
    $request = Wait-Value {
        $waiting = @(Get-Requests $Old $DenID | Where-Object { -not $_.PSObject.Properties["approved"] })
        if ($waiting.Count -gt 0) { $waiting[0].id }
    } "a sign-in asking for approval"
    Invoke-Api $Old POST "/api/dens/$DenID/requests/$request/answer" | Out-Null
    $oldHalf = Wait-Value {
        $r = @(Get-Requests $Old $DenID | Where-Object { $_.id -eq $request })
        if ($r.Count -gt 0 -and $r[0].PSObject.Properties["half"]) { $r[0].half }
    } "the approving instance's digits"
    $newHalf = Wait-Value {
        $p = @(@((Invoke-Api $New GET "/api/dens").sign_ins) | Where-Object { $_.id -eq $id })
        if ($p.Count -gt 0 -and $p[0].PSObject.Properties["half"]) { $p[0].half }
    } "the new instance's digits"
    if ($newHalf -eq $oldHalf) { Fail "both instances show the same digits" }
    if ($OldFirst) {
        Invoke-Api $Old POST "/api/dens/$DenID/requests/$request/approve" @{ digits = $newHalf } | Out-Null
        $shown = Wait-Value {
            $r = @(Get-Requests $Old $DenID | Where-Object { $_.id -eq $request -and $_.PSObject.Properties["approved"] })
            if ($r.Count -gt 0 -and $r[0].PSObject.Properties["half"]) { $r[0].half }
        } "the approved sign-in's digits"
        if ($shown -ne $oldHalf) { Fail "once it approved, the old instance shows $shown" }
        Invoke-Api $New POST "/api/dens/signin/$id/check" @{ digits = $shown } | Out-Null
    } else {
        Invoke-Api $New POST "/api/dens/signin/$id/check" @{ digits = $oldHalf } | Out-Null
        Invoke-Api $Old POST "/api/dens/$DenID/requests/$request/approve" @{ digits = $newHalf } | Out-Null
    }
    $stage = Wait-Value {
        $p = @(@((Invoke-Api $New GET "/api/dens").sign_ins) | Where-Object { $_.id -eq $id })
        if ($p.Count -gt 0 -and $p[0].stage -notin @("waiting", "check", "approved")) { $p[0].stage }
    } "the sign-in to finish"
    if ($stage -ne "done") { Fail "the sign-in ended as $stage" }
    Invoke-Api $New DELETE "/api/dens/signin/$id" | Out-Null
    Invoke-Api $Old DELETE "/api/dens/$DenID/requests/$request" | Out-Null
}

# Send-Upload uploads a file as the page does, for a channel, whose DM's go
# sealed, and returns what the local service answered. Send, for a photo
# or video on a message, sends it smaller or full, keeping both versions;
# a video's copy takes a while.
function Send-Upload($Browser, [string]$DenID, [string]$Channel, [string]$Path, [string]$Name, [string]$Send = "") {
    $query = "channel=$Channel"
    if ($Send) { $query += "&send=$Send" }
    try {
        $upload = Invoke-WebRequest -Uri "$($Browser.Origin)/api/dens/$DenID/uploads?$query" -Method POST `
            -WebSession $Browser.Session -UseBasicParsing -Headers @{ Origin = $Browser.Origin; "Dens-Filename" = $Name } `
            -ContentType "application/octet-stream" -InFile $Path -TimeoutSec 600
    } catch {
        Fail "uploading $Name failed: $($_.ErrorDetails.Message) $($_.Exception.Message)"
    }
    return $upload.Content | ConvertFrom-Json
}

# Get-JpegSize reads a JPEG's stored size from its frame header, as WxH.
function Get-JpegSize([string]$Path) {
    $d = [IO.File]::ReadAllBytes($Path)
    $i = 2
    while ($i + 9 -lt $d.Length -and $d[$i] -eq 0xFF) {
        $marker = $d[$i + 1]
        if ($marker -ge 0xC0 -and $marker -le 0xC3) {
            return "$($d[$i + 7] * 256 + $d[$i + 8])x$($d[$i + 5] * 256 + $d[$i + 6])"
        }
        $i += 2 + $d[$i + 2] * 256 + $d[$i + 3]
    }
    return "none"
}

# Get-Photo fetches a file as the owner's page gets it, under the message
# it's on, and fails unless it came as a JPEG of the size given, carrying
# its color profile and nothing of the phone's.
function Get-Photo($Browser, [string]$DenID, [string]$FileID, [string]$Size, [string]$What, [string]$Channel = "", [string]$Message = "") {
    $got = Join-Path $Work "photo-check.jpg"
    $resp = Invoke-WebRequest -Uri "$($Browser.Origin)/api/dens/$DenID/files/$FileID$(Get-Under $Channel $Message)" -WebSession $Browser.Session `
        -UseBasicParsing -OutFile $got -PassThru -TimeoutSec 60
    if ("$($resp.Headers['Content-Type'])" -ne "image/jpeg") { Fail "$What came as $($resp.Headers['Content-Type'])" }
    Test-Clean $got $What
    $stored = Get-JpegSize $got
    $text = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes($got))
    if ($stored -ne $Size -or -not $text.Contains("ICC_PROFILE")) { Fail "$What arrived at $stored, with its profile: $($text.Contains('ICC_PROFILE'))" }
}

# Get-Under is the query a file's address takes to be asked for where the
# page shows it, under its message in its channel, which a DM's file
# needs; empty for none.
function Get-Under([string]$Channel, [string]$Message) {
    if ($Message) { return "?channel=$Channel&message=$Message" }
    return ""
}

# Get-Attachments returns a message's files as an instance sees them,
# joined by spaces, "none" without any, or "gone" once it's deleted.
function Get-Attachments($Browser, [string]$DenID, [string]$Channel, [string]$Message) {
    $page = Invoke-Api $Browser GET "/api/dens/$DenID/channels/$Channel/messages?around=$Message&limit=1"
    $found = @(@($page.messages) | Where-Object { $_.id -eq $Message })
    if ($found.Count -eq 0) { return "gone" }
    $files = @(Get-Field $found[0] "attachments")
    if ($files.Count -eq 0 -or $null -eq $files[0]) { return "none" }
    return (@($files | ForEach-Object { $_.id }) -join " ")
}

# Wait-Gone waits until an instance no longer serves a file where the page
# showed it, once the den's word that it's gone reached it.
function Wait-Gone($Browser, [string]$DenID, [string]$File, [string]$Channel = "", [string]$Message = "") {
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $deadline) {
        try {
            Invoke-WebRequest -Uri "$($Browser.Origin)/api/dens/$DenID/files/$File$(Get-Under $Channel $Message)" -WebSession $Browser.Session -UseBasicParsing `
                -OutFile (Join-Path $Work "gone.bin") -TimeoutSec 60 | Out-Null
        } catch {
            return
        }
        Start-Sleep -Milliseconds 250
    }
    Fail "file $File is still served"
}

# Get-Field reads a field the answer may leave out, which strict mode
# refuses to read directly.
function Get-Field($Object, [string]$Name) {
    if ($Object.PSObject.Properties[$Name]) { return $Object.$Name }
    return $null
}

# Test-Clean fails if a file still carries what the phone put in it: its
# make and model, Apple's keys, EXIF, or a location.
function Test-Clean([string]$Path, [string]$What) {
    $text = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes($Path))
    foreach ($marker in @("com.apple.quicktime", "iPhone", "Exif", "TestPhone")) {
        if ($text.Contains($marker)) { Fail "$What arrived with '$marker'" }
    }
    if ($text -match '[+-]\d{2}\.\d{3,}[+-]\d{3}\.\d{3,}') { Fail "$What arrived with a location" }
}

# Test-Range fetches bytes From to To of a file as a player seeking does,
# under the message it's on, and fails unless they're those of the whole
# file at Path. Windows PowerShell won't set a Range header itself.
function Test-Range($Browser, [string]$DenID, [string]$FileID, [string]$Path, [int]$From, [int]$To, [string]$Channel = "", [string]$Message = "") {
    $request = [Net.HttpWebRequest]::Create("$($Browser.Origin)/api/dens/$DenID/files/$FileID$(Get-Under $Channel $Message)")
    $request.CookieContainer = $Browser.Session.Cookies
    $request.AddRange($From, $To)
    $response = $request.GetResponse()
    try {
        if ([int]$response.StatusCode -ne 206) { Fail "a range came back as $([int]$response.StatusCode)" }
        $part = New-Object IO.MemoryStream
        $response.GetResponseStream().CopyTo($part)
    } finally {
        $response.Close()
    }
    $whole = [IO.File]::ReadAllBytes($Path)
    if ([Convert]::ToBase64String($part.ToArray()) -ne [Convert]::ToBase64String($whole, $From, $To - $From + 1)) {
        Fail "a range holds the wrong bytes"
    }
}

function New-Nonce {
    $bytes = New-Object byte[] 16
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return [Convert]::ToBase64String($bytes).TrimEnd("=").Replace("+", "-").Replace("/", "_")
}

function Send-Message($Browser, [string]$DenID, [string]$Channel, [string]$Text) {
    Invoke-Api $Browser POST "/api/dens/$DenID/channels/$Channel/messages" @{ nonce = New-Nonce; text = $Text } | Out-Null
}

function Get-History($Browser, [string]$DenID, [string]$Channel) {
    $page = Invoke-Api $Browser GET "/api/dens/$DenID/channels/$Channel/messages?limit=100"
    return (@($page.messages) | ForEach-Object { $_.text }) -join "|"
}

function Get-MessageText($Browser, [string]$DenID, [string]$Channel, [string]$ID) {
    $page = Invoke-Api $Browser GET "/api/dens/$DenID/channels/$Channel/messages?limit=100"
    $texts = @(@($page.messages) | Where-Object { $_.id -eq $ID } | ForEach-Object { $_.text })
    if ($texts.Count -eq 0) { Fail "message $ID isn't in channel $Channel" }
    return $texts[0]
}

# Find-Message returns a message of a page of history, as the page is given
# it, or $null where the page doesn't hold it.
function Find-Message($Page, [string]$ID) {
    $found = @(@(Get-Field $Page "messages") | Where-Object { $null -ne $_ -and $_.id -eq $ID })
    if ($found.Count -eq 0) { return $null }
    return $found[0]
}

# Get-Message returns a message as the instance's page is given it.
function Get-Message($Browser, [string]$DenID, [string]$Channel, [string]$ID) {
    $m = Find-Message (Invoke-Api $Browser GET "/api/dens/$DenID/channels/$Channel/messages?limit=100") $ID
    if ($null -eq $m) { Fail "message $ID isn't in channel $Channel" }
    return $m
}

# Get-Shown returns the token of a DM's message as the page was shown it,
# which an edit, a tick, a forward and a reply give back.
function Get-Shown($Message) {
    $shown = Get-Field $Message "shown"
    if (-not $shown) { Fail "message $($Message.id) came with no token" }
    return [string]$shown
}

# Test-Reply says what's wrong with a reply as a reader is given it: it
# quotes text that starts as $Starts does, and the target its seal names is
# $Target. It returns "" for a reply that is right.
function Test-Reply($Reply, $Target, [string]$Starts) {
    $quote = Get-Field $Reply "reply"
    if ($null -eq $quote) { return "it quotes nothing" }
    if (-not ([string](Get-Field $quote "text")).StartsWith($Starts)) { return "it quotes: $(Get-Field $quote 'text')" }
    $ref = Get-Field $Reply "reply_ref"
    if (-not $ref) { return "its seal names no target" }
    if ([string]$ref -cne [string](Get-Field $Target "ref")) { return "its seal names another message" }
    return ""
}

function Wait-Channel($Browser, [string]$DenID) {
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline) {
        $state = Invoke-Api $Browser GET "/api/dens/$DenID/state"
        if (@($state.channels).Count -gt 0) { return @($state.channels)[0].id }
        Start-Sleep -Milliseconds 250
    }
    Fail "no channel reached instance second"
}

# Wait-Retention waits until an instance hears that the den keeps messages
# Days days, 0 for ever.
function Wait-Retention($Browser, [string]$DenID, [int]$Days) {
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline) {
        $state = Invoke-Api $Browser GET "/api/dens/$DenID/state"
        if ($state.retention -eq $Days) { return }
        Start-Sleep -Milliseconds 250
    }
    Fail "the den's retention never reached $Days days on that instance"
}

# Start-Probe joins a voice channel's call for an instance, as its page
# would: the voice probe, with Pion in the browser's place, drives the
# instance's page socket with the browser's session, over one network,
# until it hears the given member, and then what Then asks for (see
# TestVoiceProbe): ride, restart, silence, ended:REASON, share, watch:MEMBER or
# bitrate:BITS, creating the Ready file once it hears the member. Stay is how
# many seconds it stays at the end.
function Start-Probe($Browser, [string]$DenID, [string]$Channel, [string]$Hear, [string]$Network,
    [string]$Then = "", [string]$Stay = "", [string]$Ready = "") {
    $cookie = @($Browser.Session.Cookies.GetCookies([Uri]$Browser.Origin) | Where-Object { $_.Name -like "dens_session_*" })
    if ($cookie.Count -eq 0) { Fail "no browser session to call with" }
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $script:Probe
    $info.Arguments = '-test.run ^TestVoiceProbe$ -test.v -test.count=1'
    $info.UseShellExecute = $false
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.EnvironmentVariables["DENS_VOICE_PROBE"] = $Browser.Origin
    $info.EnvironmentVariables["DENS_PROBE_COOKIE"] = "$($cookie[0].Name)=$($cookie[0].Value)"
    $info.EnvironmentVariables["DENS_PROBE_DEN"] = $DenID
    $info.EnvironmentVariables["DENS_PROBE_CHANNEL"] = $Channel
    $info.EnvironmentVariables["DENS_PROBE_HEAR"] = $Hear
    $info.EnvironmentVariables["DENS_PROBE_NETWORK"] = $Network
    $info.EnvironmentVariables["DENS_PROBE_THEN"] = $Then
    $info.EnvironmentVariables["DENS_PROBE_STAY"] = $Stay
    $info.EnvironmentVariables["DENS_PROBE_READY"] = $Ready
    $process = [Diagnostics.Process]::Start($info)
    # Both streams are read as they come, so a full pipe never holds the
    # probe up.
    return [pscustomobject]@{ Process = $process; Out = $process.StandardOutput.ReadToEndAsync(); Err = $process.StandardError.ReadToEndAsync() }
}

# Wait-Ready waits for a probe to hear the other side, which it says by
# creating its Ready file.
function Wait-Ready([string]$Path, $Probe, [string]$Who) {
    $deadline = (Get-Date).AddSeconds(90)
    while (-not (Test-Path -LiteralPath $Path)) {
        if ($Probe.Process.HasExited -or (Get-Date) -gt $deadline) {
            if (-not $Probe.Process.HasExited) { $Probe.Process.Kill() }
            $Probe.Process.WaitForExit()
            Write-Host ($Probe.Out.Result + $Probe.Err.Result)
            Fail "$Who's side of the call never heard the other"
        }
        Start-Sleep -Milliseconds 250
    }
    Remove-Item -LiteralPath $Path
}

function Wait-Probe($Probe, [string]$Who) {
    if (-not $Probe.Process.WaitForExit(120000)) {
        $Probe.Process.Kill()
        Fail "$Who's side of the call didn't finish"
    }
    $Probe.Process.WaitForExit()
    Write-Host ($Probe.Out.Result + $Probe.Err.Result)
    if ($Probe.Process.ExitCode -ne 0) { Fail "$Who didn't hear the other side" }
}

function Test-Installed {
    if (Get-Service -Name "dens-*" -ErrorAction SilentlyContinue) { return $true }
    return (Test-Path -LiteralPath $DataRoot) -or (Test-Path -LiteralPath $Dens)
}

function Show-Diagnostics {
    foreach ($instance in @("main", "second", "fresh")) {
        $log = Join-Path $DataRoot "$instance\data\logs\latest.log"
        if (Test-Path -LiteralPath $log) {
            Write-Host "--- $log"
            Get-Content -LiteralPath $log -Tail 40 | ForEach-Object { Write-Host $_ }
        }
    }
    $caddyLog = Join-Path $Work "caddy\caddy.log"
    if (Test-Path -LiteralPath $caddyLog) {
        Write-Host "--- $caddyLog"
        Get-Content -LiteralPath $caddyLog -Tail 20 | ForEach-Object { Write-Host $_ }
    }
}

function Remove-Setup {
    if (Test-Path -LiteralPath $Dens) {
        foreach ($instance in @("fresh", "second", "main")) {
            if (Test-Path -LiteralPath (Join-Path $DataRoot $instance)) {
                Invoke-Native -FilePath $Dens -Arguments @("uninstall", "--instance", $instance, "--yes") -AllowFailure | Out-Null
            }
        }
    }
    if (Get-Service -Name $CaddyService -ErrorAction SilentlyContinue) {
        Stop-Service -Name $CaddyService -Force -ErrorAction SilentlyContinue
        Invoke-Native -FilePath "sc.exe" -Arguments @("delete", $CaddyService) -AllowFailure | Out-Null
    }
    if ($script:CertThumbprint) {
        Remove-Item -LiteralPath "Cert:\LocalMachine\Root\$($script:CertThumbprint)" -ErrorAction SilentlyContinue
    }
    if ($null -ne $script:HostsBackup) {
        [IO.File]::WriteAllText($HostsFile, $script:HostsBackup)
    }
    Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue
}

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Run the harness from an elevated PowerShell (Run as administrator)."
}
if (Test-Installed) {
    throw "Dens is installed on this machine. The harness installs and removes the real services; run it where Dens isn't installed."
}
if (Get-Service -Name $CaddyService -ErrorAction SilentlyContinue) {
    throw "A $CaddyService service exists from an earlier run; remove it with: sc.exe delete $CaddyService"
}

$passed = $false
try {
    New-Item -ItemType Directory -Path $Work | Out-Null
    Step "build the voice probe"
    $script:Probe = Join-Path $Work "voice-probe.exe"
    Invoke-Native -FilePath "go" -Arguments @("-C", (Split-Path -Parent $PSScriptRoot), "test", "-c", "-o", $script:Probe,
        "./internal/platform/http/client") | Out-Null
    $Release = Join-Path $Work "release"
    Copy-Item -LiteralPath (Resolve-Path -LiteralPath $ReleaseDir).ProviderPath -Destination $Release -Recurse
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $console = (Get-CimInstance Win32_ComputerSystem).UserName
    $userArgs = @()
    if (-not $console -or $console -ne $me) { $userArgs = @("-User", $me) }

    Step "install instance main, and turn hosting on"
    $mainArgs = $userArgs
    if ($ClientPort -ne 8484) { $mainArgs += @("-ClientPort", $ClientPort) }
    Invoke-Installer $mainArgs
    $owner = New-Browser "main" $ClientPort
    # The owner turns hosting on from the page, with the local password.
    $hosting = Invoke-Api $owner POST "/api/hosting" @{ on = $true; password = "local password" }
    if (-not $hosting.serving) { Fail "hosting didn't turn on" }

    Step "run Caddy as a Windows service"
    $caddyDir = Join-Path $Work "caddy"
    Expand-Archive -LiteralPath (Resolve-Path -LiteralPath $CaddyZip).ProviderPath -DestinationPath $caddyDir
    $caddy = Join-Path $caddyDir "caddy.exe"
    $storage = (Join-Path $caddyDir "data") -replace "\\", "/"
    $caddyLog = (Join-Path $caddyDir "caddy.log") -replace "\\", "/"
    $caddyfile = Join-Path $caddyDir "Caddyfile"
    $config = @"
{
	skip_install_trust
	storage file_system $storage
	http_port $HttpPort
	https_port $HttpsPort
	log {
		output file $caddyLog
	}
}
den.test:$HttpsPort {
	tls internal
	reverse_proxy 127.0.0.1:8485
}
"@
    [IO.File]::WriteAllText($caddyfile, $config)
    New-Service -Name $CaddyService -BinaryPathName "`"$caddy`" run --config `"$caddyfile`" --adapter caddyfile" -StartupType Manual | Out-Null
    Start-Service -Name $CaddyService
    $root = Join-Path $caddyDir "data\pki\authorities\local\root.crt"
    $deadline = (Get-Date).AddSeconds(30)
    while (-not (Test-Path -LiteralPath $root)) {
        if ((Get-Date) -gt $deadline) { Fail "Caddy didn't create its certificate authority" }
        Start-Sleep -Milliseconds 250
    }
    $cert = Import-Certificate -FilePath $root -CertStoreLocation "Cert:\LocalMachine\Root"
    $script:CertThumbprint = $cert.Thumbprint
    $script:HostsBackup = [IO.File]::ReadAllText($HostsFile)
    [IO.File]::AppendAllText($HostsFile, "`r`n127.0.0.1 den.test`r`n")

    Step "create the den and invite a member"
    $created = Invoke-Api $owner POST "/api/den" @{
        name = "E2E Den"; url = $DenURL; username = "alice"; display_name = "Alice"; password = "den password"
    }
    if (@($created.recovery_codes).Count -ne 10) { Fail "the owner didn't get 10 recovery codes" }
    $denID = $created.den.den_id
    Wait-Connected $owner 0 | Out-Null
    $invite = (Invoke-Api $owner POST "/api/dens/$denID/invites" @{ expires_in = 3600; max_uses = 1 }).invite

    Step "install instance second and join through Caddy"
    Invoke-Installer (@("-Instance", "second", "-ClientPort", $SecondClientPort) + $userArgs)
    $member = New-Browser "second" $SecondClientPort
    $preview = Invoke-Api $member POST "/api/dens/preview" @{ invite = $invite }
    if ($preview.den.name -ne "E2E Den") { Fail "the preview named the den $($preview.den.name)" }
    $joined = Invoke-Api $member POST "/api/dens/join" @{
        invite = $invite; username = "bob"; display_name = "Bob"; password = "bob password"
    }
    if ($joined.den.role -ne "member") { Fail "joined as $($joined.den.role)" }
    $since = Wait-Connected $member 0
    # Each install said yes to linking, and writes its row at the den once
    # its identity is there.
    Wait-Link $owner $denID "on"
    Wait-Link $member $denID "on"

    Step "chat"
    Invoke-Api $owner POST "/api/dens/$denID/channels" @{ name = "general" } | Out-Null
    $channel = Wait-Channel $member $denID
    Send-Message $member $denID $channel "hello from the member"
    Send-Message $owner $denID $channel "hello back, @bob"
    $history = Get-History $owner $denID $channel
    if ($history -ne "hello from the member|hello back, @bob") { Fail "the owner's history is: $history" }

    Step "the owner has the den keep messages 30 days"
    $preview = Invoke-Api $owner GET "/api/dens/$denID/retention?days=1"
    if ($preview.messages -ne 0) { Fail "a period of a day would delete $($preview.messages) messages sent just now" }
    Invoke-Api $owner POST "/api/dens/$denID/settings" @{ retention = 30 } | Out-Null
    Wait-Retention $member $denID 30
    Write-Host "The member heard the den's retention period."

    # The owner's status, read again after the restart.
    Invoke-Api $owner PUT "/api/dens/$denID/me/status" @{ status = "out walking" } | Out-Null

    Step "restart the den's service"
    Invoke-Native -FilePath $Dens -Arguments @("service", "restart") | Out-Null
    $since = Wait-Connected $member $since
    Write-Host "The member reconnected after the restart."
    Wait-Connected $owner 0 | Out-Null
    Send-Message $owner $denID $channel "after the restart"
    $history = Get-History $member $denID $channel
    if ($history -ne "hello from the member|hello back, @bob|after the restart") { Fail "the member's history after the restart is: $history" }
    $status = ((Invoke-Api $member GET "/api/dens/$denID/state").members | Where-Object { $_.username -eq "alice" }).status
    if ($status -cne "out walking") { Fail "after the restart the member reads the owner's status as: $status" }
    Write-Host "The owner's status reads the same through Caddy after the restart."
    Wait-Retention $member $denID 30
    Invoke-Api $owner POST "/api/dens/$denID/settings" @{ retention = 0 } | Out-Null
    Wait-Retention $member $denID 0
    Write-Host "The retention period outlived the restart, and turned off reached the member."
    $linked = Invoke-Api $member POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = "watch https://youtu.be/dQw4w9WgXcQ?si=Xa1B2c3D4e5F6g7H&t=42" }
    $linkedText = Get-MessageText $owner $denID $channel $linked.id
    if ($linkedText -cne "watch https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42") { Fail "a YouTube share link reached the channel as: $linkedText" }
    Write-Host "A YouTube share link reached the channel without its tracking, with its timestamp."

    Step "a call through the den's media ports"
    Invoke-Api $owner POST "/api/dens/$denID/channels" @{ name = "Lounge"; kind = "voice" } | Out-Null
    $lounge = Wait-Value {
        $ids = @(@((Invoke-Api $member GET "/api/dens/$denID/state").channels) | Where-Object { $_.name -eq "Lounge" } | ForEach-Object { $_.id })
        if ($ids.Count -gt 0) { $ids[0] }
    } "the voice channel on the member's side"
    $aliceID = (Invoke-Api $owner GET "/api/dens/$denID/state").me.id
    $bobID = (Invoke-Api $member GET "/api/dens/$denID/state").me.id
    # Both instances reach the den on this machine's own addresses, as
    # den.test points at loopback. Over TCP alone, as on a network that
    # blocks UDP, the member's side takes the fallback port.
    foreach ($network in @("udp", "tcp")) {
        $ownerSide = Start-Probe $owner $denID $lounge $bobID "udp"
        $memberSide = Start-Probe $member $denID $lounge $aliceID $network
        Wait-Probe $memberSide "the member, over $network,"
        Wait-Probe $ownerSide "the owner"
        # Each probe got the call's keys with the other's, which their
        # services sealed to each other's identity and passed through the den.
        foreach ($side in @($memberSide, $ownerSide)) {
            if (-not ($side.Out.Result + $side.Err.Result).Contains("the call's keys: this member's numbered")) { Fail "the call's keys didn't pass between the services" }
        }
        Write-Host "The owner and the member heard each other, the member over $network, their services passing their keys for the sealed call."
    }

    # The member's instance reaches the den through Caddy, so restarting
    # Caddy drops its connection; the call's media goes straight to the den's
    # ports and keeps going, and the member's page takes the call back.
    Step "a call rides out the den's proxy restarting"
    $memberReady = Join-Path $Work "probe-ready-member"
    $ownerReady = Join-Path $Work "probe-ready-owner"
    $ownerSide = Start-Probe $owner $denID $lounge $bobID "udp" -Stay "45"
    $memberSide = Start-Probe $member $denID $lounge $aliceID "udp" -Then "ride" -Ready $memberReady
    Wait-Ready $memberReady $memberSide "the member"
    Restart-Service -Name $CaddyService
    Wait-Probe $memberSide "the member, riding out Caddy restarting,"
    Wait-Probe $ownerSide "the owner"
    Write-Host "The member's call rode out Caddy restarting, its audio crossing throughout."

    # The member's service restarts, as on an update: its page's socket and
    # its connection to the den close together, the den holds the call, and
    # the page takes it back once the service is back.
    Step "a call rides out the member's service restarting"
    $ownerSide = Start-Probe $owner $denID $lounge $bobID "udp" -Stay "45"
    $memberSide = Start-Probe $member $denID $lounge $aliceID "udp" -Then "restart" -Ready $memberReady
    Wait-Ready $memberReady $memberSide "the member"
    Invoke-Native -FilePath $Dens -Arguments @("service", "restart", "--instance", "second") | Out-Null
    Wait-Probe $memberSide "the member, riding out its service restarting,"
    Wait-Probe $ownerSide "the owner"
    Write-Host "The member's call rode out its service restarting, its audio crossing throughout."

    Step "staff mute the member in the call, then disconnect them"
    $ownerSide = Start-Probe $owner $denID $lounge $bobID "udp" -Then "silence" -Ready $ownerReady
    $memberSide = Start-Probe $member $denID $lounge $aliceID "udp" -Then "ended:disconnected_by_staff" -Ready $memberReady
    Wait-Ready $ownerReady $ownerSide "the owner"
    Wait-Ready $memberReady $memberSide "the member"
    Invoke-Api $owner POST "/api/dens/$denID/members/$bobID/voice-mute" @{ muted = $true } | Out-Null
    Wait-Probe $ownerSide "the owner, hearing the member go quiet,"
    Invoke-Api $owner POST "/api/dens/$denID/members/$bobID/voice-mute" @{ muted = $false } | Out-Null
    Invoke-Api $owner POST "/api/dens/$denID/members/$bobID/disconnect" @{} | Out-Null
    Wait-Probe $memberSide "the member, disconnected by staff,"
    Write-Host "A staff mute silenced the member for the owner, and a staff disconnect ended the member's call."

    # The member shares their screen, with sound, and the owner watches it:
    # Pion's VP9 packets cross the den's media ports, and the den asks the
    # sharer for a keyframe as the owner's section opens.
    Step "the member shares their screen, and the owner watches it"
    $memberSide = Start-Probe $member $denID $lounge $aliceID "udp" -Then "share" -Stay "15" -Ready $memberReady
    $ownerSide = Start-Probe $owner $denID $lounge $bobID "udp" -Then "watch:$bobID" -Ready $ownerReady
    Wait-Probe $ownerSide "the owner, watching the member's share,"
    Wait-Probe $memberSide "the member, sharing their screen,"
    # Both probes said they were ready, which nothing waited for here.
    foreach ($ready in @($memberReady, $ownerReady)) {
        if (Test-Path -LiteralPath $ready) { Remove-Item -LiteralPath $ready }
    }
    Write-Host "The owner watched the member's share, its screen and its sound, and the sharer got a keyframe request."

    # Staff change the voice channel's bitrate mid-call, and both members'
    # next offers ask for it.
    Step "a voice channel's new bitrate reaches the call in progress"
    $ownerSide = Start-Probe $owner $denID $lounge $bobID "udp" -Then "bitrate:48000" -Ready $ownerReady
    $memberSide = Start-Probe $member $denID $lounge $aliceID "udp" -Then "bitrate:48000" -Ready $memberReady
    Wait-Ready $ownerReady $ownerSide "the owner"
    Wait-Ready $memberReady $memberSide "the member"
    Invoke-Api $owner PATCH "/api/dens/$denID/channels/$lounge" @{ bitrate = 48000 } | Out-Null
    Wait-Probe $ownerSide "the owner, at the new bitrate,"
    Wait-Probe $memberSide "the member, at the new bitrate,"
    Write-Host "Both members' next offers asked for the channel's new bitrate."

    Step "a phone photo with GPS data"
    $photo = Join-Path $PSScriptRoot "test\gps-photo.jpg"
    try {
        $upload = Invoke-WebRequest -Uri "$($member.Origin)/api/dens/$denID/uploads" -Method POST -WebSession $member.Session `
            -UseBasicParsing -Headers @{ Origin = $member.Origin; "Dens-Filename" = "IMG_0001.jpg" } `
            -ContentType "application/octet-stream" -InFile $photo -TimeoutSec 60
    } catch {
        Fail "the upload failed: $($_.ErrorDetails.Message) $($_.Exception.Message)"
    }
    $file = $upload.Content | ConvertFrom-Json
    # Orientation 6 turns the 400x300 photo a quarter: it shows 300x400.
    if (-not $file.stripped -or $file.width -ne 300 -or $file.height -ne 400 -or -not $file.thumb) {
        Fail "the upload came back as $($upload.Content)"
    }
    Invoke-Api $member POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = ""; attachments = @($file.id) } | Out-Null
    $latin1 = [Text.Encoding]::GetEncoding(28591)
    foreach ($variant in @("", "/thumb")) {
        $got = Join-Path $Work "photo.jpg"
        $resp = Invoke-WebRequest -Uri "$($owner.Origin)/api/dens/$denID/files/$($file.id)$variant" -WebSession $owner.Session `
            -UseBasicParsing -OutFile $got -PassThru -TimeoutSec 60
        if ("$($resp.Headers['Content-Type'])" -ne "image/jpeg") { Fail "the photo$variant came as $($resp.Headers['Content-Type'])" }
        $text = $latin1.GetString([IO.File]::ReadAllBytes($got))
        foreach ($marker in @("TestPhone", "GPSLatitude", "Taken at home", "ns.adobe.com")) {
            if ($text.Contains($marker)) { Fail "the photo$variant arrived with '$marker'" }
        }
    }
    $stored = @(Get-ChildItem -File (Join-Path $DataRoot "main\data\uploads"))
    foreach ($f in $stored) {
        if ($latin1.GetString([IO.File]::ReadAllBytes($f.FullName)).Contains("JFIF")) { Fail "$($f.Name) is stored in the clear" }
    }
    Write-Host "The photo arrived stripped, with a preview; the den holds $($stored.Count) sealed files."

    Step "a phone video with GPS data, and an iPhone HEIC"
    $media = Join-Path $PSScriptRoot "..\internal\media\ffmpeg\testdata"
    $file = Send-Upload $member $denID "" (Join-Path $media "with-gps.mov") "IMG_0003.MOV"
    # 568x320, turned a quarter, for four seconds.
    if (-not $file.stripped -or $file.type -ne "video/mp4" -or $file.width -ne 320 -or $file.height -ne 568 -or
        -not (Get-Field $file "thumb") -or (Get-Field $file "duration_ms") -lt 3900) {
        Fail "the video came back as $($file | ConvertTo-Json -Compress)"
    }
    $videoFile = $file.id
    $videoMessage = (Invoke-Api $member POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = ""; attachments = @($file.id) }).id
    $got = Join-Path $Work "video.mp4"
    $resp = Invoke-WebRequest -Uri "$($owner.Origin)/api/dens/$denID/files/$($file.id)" -WebSession $owner.Session `
        -UseBasicParsing -OutFile $got -PassThru -TimeoutSec 60
    if ("$($resp.Headers['Content-Type'])" -ne "video/mp4") { Fail "the video came as $($resp.Headers['Content-Type'])" }
    Test-Clean $got "the video"
    Test-Range $owner $denID $file.id $got 200000 299999
    $resp = Invoke-WebRequest -Uri "$($owner.Origin)/api/dens/$denID/files/$($file.id)/thumb" -WebSession $owner.Session `
        -UseBasicParsing -OutFile (Join-Path $Work "video-preview.jpg") -PassThru -TimeoutSec 60
    if ("$($resp.Headers['Content-Type'])" -ne "image/jpeg") { Fail "the video's preview came as $($resp.Headers['Content-Type'])" }
    $file = Send-Upload $member $denID "" (Join-Path $media "rotated.heic") "IMG_0004.HEIC"
    if (-not (Get-Field $file "converted") -or $file.type -ne "image/jpeg" -or $file.name -ne "IMG_0004.jpg" -or
        $file.width -ne 3024 -or $file.height -ne 4032 -or -not (Get-Field $file "thumb")) {
        Fail "the HEIC came back as $($file | ConvertTo-Json -Compress)"
    }
    $heicFile = $file.id
    $heicMessage = (Invoke-Api $member POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = ""; attachments = @($file.id) }).id
    $got = Join-Path $Work "heic.jpg"
    $resp = Invoke-WebRequest -Uri "$($owner.Origin)/api/dens/$denID/files/$($file.id)" -WebSession $owner.Session `
        -UseBasicParsing -OutFile $got -PassThru -TimeoutSec 60
    if ("$($resp.Headers['Content-Type'])" -ne "image/jpeg") { Fail "the HEIC came as $($resp.Headers['Content-Type'])" }
    Test-Clean $got "the HEIC"
    Write-Host "The video arrived stripped with its preview and plays from any byte; the HEIC arrived as a JPEG."

    Step "a member at their limit swaps a file for a smaller one, and deletes another"
    $used = (Invoke-Api $member GET "/api/dens/$denID/storage").used
    # The member's space is exactly what their files take.
    Invoke-Api $owner POST "/api/dens/$denID/settings" @{ limits = @{ file_size = 1048576; member_storage = $used; den_storage = 21474836480 } } | Out-Null
    $refused = $false
    try {
        Invoke-WebRequest -Uri "$($member.Origin)/api/dens/$denID/uploads" -Method POST -WebSession $member.Session -UseBasicParsing `
            -Headers @{ Origin = $member.Origin; "Dens-Filename" = "extra.jpg" } -ContentType "application/octet-stream" -InFile $photo `
            -TimeoutSec 60 | Out-Null
    } catch {
        $refused = $true
    }
    if (-not $refused) { Fail "an upload past the member's space went through" }
    $largest = @((Invoke-Api $member GET "/api/dens/$denID/files").files)
    if ($largest.Count -eq 0 -or $largest[0].id -ne $heicFile -or (Get-Field $largest[0] "message_id") -ne $heicMessage) {
        Fail "the member's largest file is listed as $($largest | ConvertTo-Json -Compress -Depth 4)"
    }
    try {
        $upload = Invoke-WebRequest -Uri "$($member.Origin)/api/dens/$denID/uploads?replaces=$heicFile" -Method POST -WebSession $member.Session `
            -UseBasicParsing -Headers @{ Origin = $member.Origin; "Dens-Filename" = "smaller.jpg" } -ContentType "application/octet-stream" `
            -InFile $photo -TimeoutSec 60
    } catch {
        Fail "the swap's upload failed: $($_.ErrorDetails.Message) $($_.Exception.Message)"
    }
    $swapped = ($upload.Content | ConvertFrom-Json).id
    Invoke-Api $member POST "/api/dens/$denID/messages/$heicMessage/files/$heicFile/swap?channel=$channel" @{ upload = $swapped } | Out-Null
    $seen = Get-Attachments $owner $denID $channel $heicMessage
    if ($seen -ne $swapped) { Fail "the owner sees the swapped message with: $seen" }
    Wait-Gone $owner $denID $heicFile
    Invoke-Api $member POST "/api/dens/$denID/messages/$videoMessage/files/$videoFile/remove?channel=$channel" @{} | Out-Null
    $seen = Get-Attachments $owner $denID $channel $videoMessage
    if ($seen -ne "gone") { Fail "the video's message, left with nothing, stayed: $seen" }
    $after = (Invoke-Api $member GET "/api/dens/$denID/storage").used
    if ($after -ge $used / 2) { Fail "the member's files still take $after bytes" }
    Invoke-Api $owner POST "/api/dens/$denID/settings" @{ limits = @{ file_size = 26214400; member_storage = 2147483648; den_storage = 21474836480 } } | Out-Null
    Write-Host "The swap took the HEIC's place within the member's space, the delete took the video and its message, and the owner sees both."

    Step "photos go as smaller copies, unless the member sends one full size"
    $file = Send-Upload $member $denID "" (Join-Path $media "rotated.heic") "IMG_0006.HEIC" "smaller"
    $versions = Get-Field $file "versions"
    if ($null -eq $versions -or $versions.sent -ne "smaller" -or $file.width -ne 1920 -or $file.height -ne 2560 -or
        $versions.full.width -ne 3024 -or $versions.full.height -ne 4032 -or -not $versions.full.fits) {
        Fail "the photo went as $($file | ConvertTo-Json -Compress -Depth 4)"
    }
    Invoke-Api $member POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = ""; attachments = @($file.id) } | Out-Null
    Get-Photo $owner $denID $file.id "1920x2560" "the copy"
    $file = Send-Upload $member $denID "" (Join-Path $media "rotated.heic") "IMG_0007.HEIC" "smaller"
    $switched = Invoke-Api $member POST "/api/dens/$denID/uploads/$($file.id)/switch" @{ to = "full" }
    if ($switched.id -eq $file.id -or $switched.versions.sent -ne "full" -or $switched.width -ne 3024 -or $switched.height -ne 4032) {
        Fail "the switch came back as $($switched | ConvertTo-Json -Compress -Depth 4)"
    }
    Invoke-Api $member POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = ""; attachments = @($switched.id) } | Out-Null
    Get-Photo $owner $denID $switched.id "3024x4032" "the full size"
    Write-Host "The HEIC went as an upright copy at 1920x2560 in its own colors, and the one switched to full size went full size."

    Step "a phone video too large for the den goes as a smaller copy that fits"
    Invoke-Api $owner POST "/api/dens/$denID/settings" @{ limits = @{ file_size = 1048576; member_storage = 2147483648; den_storage = 21474836480 } } | Out-Null
    Wait-Value { (Invoke-Api $member GET "/api/dens/$denID/state").limits.file_size -eq 1048576 } "the lowered limit on the member's side" | Out-Null
    # 1.3 MB of 640x360 at 60 frames a second, sent full size by the setting.
    $file = Send-Upload $member $denID "" (Join-Path $media "grain-60fps.mp4") "grain.mp4" "full"
    $versions = Get-Field $file "versions"
    if ($null -eq $versions -or $versions.sent -ne "smaller" -or $versions.full.fits -or $file.width -ne 640 -or $file.height -ne 360) {
        Fail "the video went as $($file | ConvertTo-Json -Compress -Depth 4)"
    }
    Invoke-Api $member POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = ""; attachments = @($file.id) } | Out-Null
    $got = Join-Path $Work "grain-copy.mp4"
    $resp = Invoke-WebRequest -Uri "$($owner.Origin)/api/dens/$denID/files/$($file.id)" -WebSession $owner.Session `
        -UseBasicParsing -OutFile $got -PassThru -TimeoutSec 60
    if ("$($resp.Headers['Content-Type'])" -ne "video/mp4") { Fail "the copy came as $($resp.Headers['Content-Type'])" }
    $bytes = (Get-Item $got).Length
    if (-not $latin1.GetString([IO.File]::ReadAllBytes($got)).Contains("av01") -or $bytes -gt 1048576) {
        Fail "the copy arrived as $bytes bytes, without AV1 or over the limit"
    }
    Test-Clean $got "the copy"
    Test-Range $owner $denID $file.id $got 100000 199999
    $preview = Join-Path $Work "grain-preview.jpg"
    $resp = Invoke-WebRequest -Uri "$($owner.Origin)/api/dens/$denID/files/$($file.id)/thumb" -WebSession $owner.Session `
        -UseBasicParsing -OutFile $preview -PassThru -TimeoutSec 60
    if ("$($resp.Headers['Content-Type'])" -ne "image/jpeg" -or (Get-JpegSize $preview) -ne "640x360") {
        Fail "the copy's preview came as $($resp.Headers['Content-Type']) at $(Get-JpegSize $preview)"
    }
    Invoke-Api $owner POST "/api/dens/$denID/settings" @{ limits = @{ file_size = 26214400; member_storage = 2147483648; den_storage = 21474836480 } } | Out-Null
    Wait-Value { (Invoke-Api $member GET "/api/dens/$denID/state").limits.file_size -eq 26214400 } "the limit back on the member's side" | Out-Null
    Write-Host "The video went as an AV1 copy of $bytes bytes within the 1 MiB limit, with its preview, and plays from any byte."

    Step "the member's cache keeps what they viewed across both restarts, and drops what went"
    $cachedPhoto = Send-Upload $owner $denID $channel $photo "cached.jpg"
    $cachedMessage = (Invoke-Api $owner POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = ""; attachments = @($cachedPhoto.id) }).id
    $cachedVideo = Send-Upload $owner $denID $channel (Join-Path $media "with-gps.mov") "cached.mov"
    $cachedVideoMessage = (Invoke-Api $owner POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = ""; attachments = @($cachedVideo.id) }).id
    $toEdit = (Invoke-Api $owner POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = "to be edited" }).id
    $toDelete = (Invoke-Api $owner POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = "to be deleted" }).id
    # The member's page loads the channel, and shows its photo and video.
    Get-History $member $denID $channel | Out-Null
    $videoCopy = Join-Path $Work "cached-video.mp4"
    foreach ($fetch in @(@("$($cachedPhoto.id)", "cached-photo.jpg", $cachedMessage), @("$($cachedPhoto.id)/thumb", "cached-preview.jpg", $cachedMessage),
            @("$($cachedVideo.id)", "cached-video.mp4", $cachedVideoMessage))) {
        Invoke-WebRequest -Uri "$($member.Origin)/api/dens/$denID/files/$($fetch[0])$(Get-Under $channel $fetch[2])" -WebSession $member.Session -UseBasicParsing `
            -OutFile (Join-Path $Work $fetch[1]) -TimeoutSec 60 | Out-Null
    }
    if ((Invoke-Api $member GET "/api/settings").cacheUsed -le 0) { Fail "the member's cache holds nothing" }
    # The member's service stops, the owner deletes the photo, and the den
    # restarts, so nothing remains of the delete but the den's changes.
    Invoke-Native -FilePath $Dens -Arguments @("service", "stop", "--instance", "second") | Out-Null
    Invoke-Api $owner DELETE "/api/dens/$denID/messages/$cachedMessage" | Out-Null
    Invoke-Api $owner PATCH "/api/dens/$denID/messages/$($toEdit)?channel=$channel" @{ revision = 1; text = "edited while away" } | Out-Null
    Invoke-Api $owner DELETE "/api/dens/$denID/messages/$toDelete" | Out-Null
    Invoke-Native -FilePath $Dens -Arguments @("service", "restart") | Out-Null
    Wait-Connected $owner 0 | Out-Null
    Invoke-Native -FilePath $Dens -Arguments @("service", "start", "--instance", "second") | Out-Null
    Wait-Connected $member 0 | Out-Null
    Wait-Gone $member $denID $cachedPhoto.id $channel $cachedMessage
    # The edit and the delete reached the member's history.
    $readsRight = { param($h) $h.Contains("edited while away") -and -not $h.Contains("to be deleted") }
    Wait-Value { & $readsRight (Get-History $member $denID $channel) } "the edit and the delete in the member's history" | Out-Null
    # With the den stopped, the video plays from the member's cache, and the
    # channel reads from it.
    Invoke-Native -FilePath $Dens -Arguments @("service", "stop") | Out-Null
    $history = Get-History $member $denID $channel
    if (-not (& $readsRight $history)) { Fail "the member's history with the den stopped: $history" }
    $again = Join-Path $Work "cached-video-again.mp4"
    Invoke-WebRequest -Uri "$($member.Origin)/api/dens/$denID/files/$($cachedVideo.id)$(Get-Under $channel $cachedVideoMessage)" -WebSession $member.Session -UseBasicParsing `
        -OutFile $again -TimeoutSec 60 | Out-Null
    if ([Convert]::ToBase64String([IO.File]::ReadAllBytes($again)) -ne [Convert]::ToBase64String([IO.File]::ReadAllBytes($videoCopy))) {
        Fail "the cached video came back changed"
    }
    Test-Range $member $denID $cachedVideo.id $videoCopy 100000 199999 $channel $cachedVideoMessage
    $restarted = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    Invoke-Native -FilePath $Dens -Arguments @("service", "start") | Out-Null
    Wait-Connected $owner 0 | Out-Null
    Wait-Connected $member $restarted | Out-Null
    Write-Host "The deleted photo left the member's cache as they came back, an edit and a delete reached their history, and the video and the channel read from the cache with the den stopped."

    Step "a private DM, written at once, and the members' codes compared"
    $state = Invoke-Api $owner GET "/api/dens/$denID/state"
    $bob = (@($state.members) | Where-Object { $_.username -eq "bob" }).id
    $alice = $state.me.id
    $dm = (Invoke-Api $owner POST "/api/dens/$denID/dms" @{ member_id = $bob }).id
    Wait-Value { @((Invoke-Api $member GET "/api/dens/$denID/state").channels) | Where-Object { $_.id -eq $dm } } "the DM on the member's side" | Out-Null
    Wait-Identity $owner $denID $bob
    Wait-Identity $member $denID $alice
    # Both write at the same moment, neither typing a digit: each Dens makes
    # the DM a key as it sends, and the slower takes the den's.
    $sends = @((Send-Async $owner $denID $dm "a private word"), (Send-Async $member $denID $dm "a word back"))
    [System.Threading.Tasks.Task]::WaitAll([System.Threading.Tasks.Task[]]$sends)
    foreach ($sent in $sends) {
        if (-not $sent.Result.IsSuccessStatusCode) { Fail "a DM sent at the same moment was refused with $([int]$sent.Result.StatusCode)" }
    }
    foreach ($side in @($owner, $member)) {
        $history = Get-History $side $denID $dm
        if (-not $history.Contains("a private word") -or -not $history.Contains("a word back")) { Fail "the DM reads: $history" }
    }
    # Each types the code the other reads out.
    $ownerCode = (Invoke-Api $owner GET "/api/dens/$denID/members/$bob/code").mine
    $memberCode = (Invoke-Api $member GET "/api/dens/$denID/members/$alice/code").mine
    if ($ownerCode -eq $memberCode) { Fail "both members have the same code" }
    $refused = Invoke-Refused $owner "/api/dens/$denID/members/$bob/compare" @{ digits = "0000 0000 0000 0000 0000" }
    if ($refused -notmatch "don't match") { Fail "the wrong digits: $refused" }
    $compared = Invoke-Api $owner POST "/api/dens/$denID/members/$bob/compare" @{ digits = $memberCode }
    if (-not $compared.PSObject.Properties["verified"] -or -not $compared.verified) { Fail "alice's comparison didn't mark bob verified" }
    $compared = Invoke-Api $member POST "/api/dens/$denID/members/$alice/compare" @{ digits = $ownerCode }
    if (-not $compared.PSObject.Properties["verified"] -or -not $compared.verified) { Fail "bob's comparison didn't mark alice verified" }
    # The den can't read a DM, so the sender's Dens takes the tracking out.
    $linked = Invoke-Api $owner POST "/api/dens/$denID/channels/$dm/messages" @{ nonce = New-Nonce; text = "watch https://youtu.be/dQw4w9WgXcQ?si=Xa1B2c3D4e5F6g7H&t=42" }
    $linkedText = Get-MessageText $member $denID $dm $linked.id
    if ($linkedText -cne "watch https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42") { Fail "a YouTube share link reached the DM as: $linkedText" }
    # The den can't read a DM either to edit it, tick it, forward it or
    # quote it, so each is the member's own Dens's, and held to the message
    # its page was shown: it gives the message's token back.
    $todo = (Invoke-Api $owner POST "/api/dens/$denID/channels/$dm/messages" @{ nonce = New-Nonce; text = "[ ] item 0`n[ ] item 1" }).id
    $shown = Get-Shown (Get-Message $owner $denID $dm $todo)
    $left = (Invoke-Api $owner POST "/api/dens/$denID/messages/$todo/tasks/1?channel=$dm" @{ checked = $true; text = "item 1"; shown = $shown }).text
    if ($left -cne "[ ] item 0`n[x] item 1") { Fail "the owner's tick in the DM left: $left" }
    $want = "[x] item 0`n[x] item 1`n[ ] item 2"
    $now = Get-Message $owner $denID $dm $todo
    $left = (Invoke-Api $owner PATCH "/api/dens/$denID/messages/$($todo)?channel=$dm" @{ revision = $now.revision; text = $want; shown = (Get-Shown $now) }).text
    if ($left -cne $want) { Fail "the owner's edit in the DM left: $left" }
    # The member's page reads from its cache, which the den's events fill.
    $target = $null
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $deadline) {
        $target = Find-Message (Invoke-Api $member GET "/api/dens/$denID/channels/$dm/messages?limit=100") $todo
        if ($null -ne $target -and $target.text -ceq $want) { break }
        Start-Sleep -Milliseconds 250
    }
    if ($null -eq $target -or $target.text -cne $want) { Fail "the owner's list didn't reach the member as edited" }
    $answer = (Invoke-Api $member POST "/api/dens/$denID/channels/$dm/messages" @{ nonce = New-Nonce; text = "on it"; reply_to = $todo; reply_shown = (Get-Shown $target) }).id
    $wrong = Test-Reply (Get-Message $owner $denID $dm $answer) (Get-Message $owner $denID $dm $todo) "[x] item 0"
    if ($wrong) { Fail "the member's reply reached the owner wrong: $wrong" }
    $carried = (Invoke-Api $member POST "/api/dens/$denID/messages/$todo/forward?channel=$dm" @{ den = $denID; channel = $dm; nonce = New-Nonce; shown = (Get-Shown $target) }).id
    $copy = Get-Message $member $denID $dm $carried
    if (-not (Get-Field $copy "forwarded") -or $copy.text -cne $want) { Fail "the member's forward of the list reads: $($copy.text)" }
    $unheld = Invoke-Refused $owner "/api/dens/$denID/messages/$($todo)?channel=$dm" @{ revision = 3; text = "unheld" } "PATCH"
    if ($unheld -notlike "*Reload the page, then try that again.*") { Fail "an edit in the DM with no token: $unheld" }
    $other = Get-Shown (Get-Message $owner $denID $dm $linked.id)
    $unheld = Invoke-Refused $owner "/api/dens/$denID/messages/$($todo)?channel=$dm" @{ revision = 3; text = "unheld"; shown = $other } "PATCH"
    if ($unheld -notlike "*That isn't the message shown here anymore.*") { Fail "an edit with another message's token: $unheld" }
    if ((Get-MessageText $owner $denID $dm $todo) -cne $want) { Fail "a refused edit changed the list" }
    try {
        $upload = Invoke-WebRequest -Uri "$($member.Origin)/api/dens/$denID/uploads?channel=$dm" -Method POST -WebSession $member.Session `
            -UseBasicParsing -Headers @{ Origin = $member.Origin; "Dens-Filename" = "IMG_0002.jpg" } `
            -ContentType "application/octet-stream" -InFile $photo -TimeoutSec 60
    } catch {
        Fail "the DM upload failed: $($_.ErrorDetails.Message) $($_.Exception.Message)"
    }
    $file = $upload.Content | ConvertFrom-Json
    if (-not $file.stripped -or $file.width -ne 300 -or $file.height -ne 400 -or -not $file.thumb) {
        Fail "the DM upload came back as $($upload.Content)"
    }
    $sent = (Invoke-Api $member POST "/api/dens/$denID/channels/$dm/messages" @{ nonce = New-Nonce; text = ""; attachments = @($file.id) }).id
    Get-History $owner $denID $dm | Out-Null
    foreach ($variant in @("", "/thumb")) {
        $got = Join-Path $Work "dm-photo.jpg"
        $resp = Invoke-WebRequest -Uri "$($owner.Origin)/api/dens/$denID/files/$($file.id)$variant$(Get-Under $dm $sent)" -WebSession $owner.Session `
            -UseBasicParsing -OutFile $got -PassThru -TimeoutSec 60
        if ("$($resp.Headers['Content-Type'])" -ne "image/jpeg") { Fail "the DM photo$variant came as $($resp.Headers['Content-Type'])" }
        $text = $latin1.GetString([IO.File]::ReadAllBytes($got))
        foreach ($marker in @("TestPhone", "GPSLatitude", "Taken at home", "ns.adobe.com")) {
            if ($text.Contains($marker)) { Fail "the DM photo$variant arrived with '$marker'" }
        }
    }
    $file = Send-Upload $member $denID $dm (Join-Path $media "rotated.heic") "IMG_0008.HEIC" "smaller"
    $versions = Get-Field $file "versions"
    if ($null -eq $versions -or $versions.sent -ne "smaller" -or $file.height -ne 2560 -or $versions.full.height -ne 4032) {
        Fail "the DM photo went as $($file | ConvertTo-Json -Compress -Depth 4)"
    }
    $sent = (Invoke-Api $member POST "/api/dens/$denID/channels/$dm/messages" @{ nonce = New-Nonce; text = ""; attachments = @($file.id) }).id
    Get-History $owner $denID $dm | Out-Null
    Get-Photo $owner $denID $file.id "1920x2560" "the DM photo's copy" $dm $sent
    $file = Send-Upload $member $denID $dm (Join-Path $media "with-gps.mov") "IMG_0005.MOV"
    if ($file.type -ne "video/mp4" -or $file.width -ne 320 -or -not (Get-Field $file "thumb") -or (Get-Field $file "duration_ms") -lt 3900) {
        Fail "the DM video came back as $($file | ConvertTo-Json -Compress)"
    }
    $sent = (Invoke-Api $member POST "/api/dens/$denID/channels/$dm/messages" @{ nonce = New-Nonce; text = ""; attachments = @($file.id) }).id
    # The owner's Dens learns the video's key from the message, which the
    # page reads before it asks for the file under it.
    Get-History $owner $denID $dm | Out-Null
    $got = Join-Path $Work "dm-video.mp4"
    $resp = Invoke-WebRequest -Uri "$($owner.Origin)/api/dens/$denID/files/$($file.id)$(Get-Under $dm $sent)" -WebSession $owner.Session `
        -UseBasicParsing -OutFile $got -PassThru -TimeoutSec 60
    if ("$($resp.Headers['Content-Type'])" -ne "video/mp4") { Fail "the DM video came as $($resp.Headers['Content-Type'])" }
    Test-Clean $got "the DM video"
    Test-Range $owner $denID $file.id $got 200000 299999 $dm $sent
    $file = Send-Upload $member $denID $dm (Join-Path $media "with-gps.mov") "IMG_0009.MOV" "smaller"
    $versions = Get-Field $file "versions"
    if ($null -eq $versions -or $versions.sent -ne "smaller" -or $file.width -ne 320 -or $file.height -ne 568 -or -not (Get-Field $file "thumb")) {
        Fail "the DM video went as $($file | ConvertTo-Json -Compress -Depth 4)"
    }
    $sent = (Invoke-Api $member POST "/api/dens/$denID/channels/$dm/messages" @{ nonce = New-Nonce; text = ""; attachments = @($file.id) }).id
    Get-History $owner $denID $dm | Out-Null
    $got = Join-Path $Work "dm-video-copy.mp4"
    $resp = Invoke-WebRequest -Uri "$($owner.Origin)/api/dens/$denID/files/$($file.id)$(Get-Under $dm $sent)" -WebSession $owner.Session `
        -UseBasicParsing -OutFile $got -PassThru -TimeoutSec 60
    if ("$($resp.Headers['Content-Type'])" -ne "video/mp4" -or -not $latin1.GetString([IO.File]::ReadAllBytes($got)).Contains("av01")) {
        Fail "the DM video's copy came as $($resp.Headers['Content-Type']), without AV1"
    }
    Test-Clean $got "the DM video's copy"
    $resp = Invoke-WebRequest -Uri "$($owner.Origin)/api/dens/$denID/files/$($file.id)/thumb$(Get-Under $dm $sent)" -WebSession $owner.Session `
        -UseBasicParsing -OutFile (Join-Path $Work "dm-video-copy.jpg") -PassThru -TimeoutSec 60
    if ("$($resp.Headers['Content-Type'])" -ne "image/jpeg") { Fail "the DM video's copy has a preview of $($resp.Headers['Content-Type'])" }
    # The -shm file holds only the write-ahead log's index, where a write in
    # progress locks bytes that would refuse the read.
    $dbFiles = @(Get-ChildItem -File (Join-Path $DataRoot "main\data\db") | Where-Object { $_.Name -notlike "*-shm" })
    if ($dbFiles.Count -eq 0) { Fail "no database files to look in" }
    foreach ($f in $dbFiles) {
        if ($latin1.GetString((Read-Shared $f.FullName)).Contains("a private word")) { Fail "$($f.Name) holds the DM's text" }
    }
    Write-Host "The DM opened at once, written by both at the same moment, and the members compared codes; its text, a link without its tracking, its photo, a photo's and a video's smaller copies and a video reached the other side sealed."

    Step "two members tick one checklist at the same moment"
    $text = (0..5 | ForEach-Object { "[ ] item $_" }) -join "`n"
    $list = Invoke-Api $owner POST "/api/dens/$denID/channels/$channel/messages" @{ nonce = New-Nonce; text = $text; editors = @($bob) }
    $ticks = foreach ($n in 0..5) {
        $who = $owner
        if ($n % 2 -eq 1) { $who = $member }
        Send-Tick $who $denID $list.id $n
    }
    [System.Threading.Tasks.Task]::WaitAll([System.Threading.Tasks.Task[]]$ticks)
    foreach ($t in $ticks) {
        if (-not $t.Result.IsSuccessStatusCode) { Fail "a tick failed with $([int]$t.Result.StatusCode)" }
    }
    # The member's page reads from its cache, which the den's events fill,
    # and the last tick's can still be on its way.
    $want = (0..5 | ForEach-Object { "[x] item $_" }) -join "`n"
    $got = ""
    $deadline = (Get-Date).AddSeconds(10)
    while ($got -ne $want -and (Get-Date) -lt $deadline) {
        $page = Invoke-Api $member GET "/api/dens/$denID/channels/$channel/messages?limit=10"
        $got = (@($page.messages) | Where-Object { $_.id -eq $list.id }).text
        if ($got -ne $want) { Start-Sleep -Milliseconds 250 }
    }
    if ($got -ne $want) { Fail "the checklist reads: $got" }
    Write-Host "Every tick from both members stayed."

    Step "recover the member's account on instance fresh"
    Invoke-Installer (@("-Instance", "fresh", "-ClientPort", $FreshClientPort) + $userArgs)
    $fresh = New-Browser "fresh" $FreshClientPort
    $started = Get-Date
    # By address, as someone with no invite would, and in the wrong case.
    $recovered = Invoke-Api $fresh POST "/api/dens/signin" @{
        den = $DenURL; username = "Bob"; recovery_code = @($joined.recovery_codes)[0]; password = "new bob password"
    }
    if ($recovered.recovery_codes_left -ne 9 -or $recovered.signed_out -ne 1) {
        Fail "recovering left $($recovered.recovery_codes_left) codes and signed out $($recovered.signed_out) devices"
    }
    $ownerDen = @((Invoke-Api $owner GET "/api/dens").dens)[0]
    if ($recovered.den.fingerprint -ne $ownerDen.fingerprint) { Fail "instance fresh found den $($recovered.den.fingerprint), not the owner's" }
    $out = Wait-Out $member "revoked" $started
    if (-not $out.Reason.StartsWith("Your den password was changed on another device")) { Fail "instance second was told: '$($out.Reason)'" }
    if ($out.Took -gt 5000) { Fail "the new password took $($out.Took) ms to sign instance second out" }
    Wait-Connected $fresh 0 | Out-Null
    Write-Host "Instance fresh signed in with a recovery code, shows the owner's den ID, and signed second out within $($out.Took) ms."
    if (@((Invoke-Api $fresh GET "/api/dens").dens)[0].seal) { Fail "a recovery code brought a DM seal" }
    $history = Get-History $fresh $denID $dm
    if ($history -match "a private word") { Fail "instance fresh read the DM without the seal" }
    if (-not $joined.seal_new) { Fail "joining showed no new DM seal" }
    Invoke-Api $fresh POST "/api/dens/$denID/seal" @{ seal = $joined.seal } | Out-Null
    $history = Get-History $fresh $denID $dm
    if (-not $history.Contains("a private word")) { Fail "with the seal typed, the DM reads: $history" }
    Write-Host "Instance fresh reads the DM once the member typed their seal."
    $refused = Invoke-Refused $member "/api/dens/signin" @{ den = $DenURL; username = "bob"; password = "bob password" }
    if ($refused -notmatch "don't match") { Fail "signing in with the old password: $refused" }
    Approve-SignIn $member $fresh $denID "new bob password"
    Wait-Connected $member 0 | Out-Null
    $history = Get-History $member $denID $dm
    if (-not $history.Contains("a private word")) { Fail "the approved instance's DM reads: $history" }
    Write-Host "The old password is gone; the new one signs instance second in again once fresh approves it, and hands it the seal."

    Step "sign instance second out from instance fresh"
    $devices = @((Invoke-Api $fresh GET "/api/dens/$denID/devices").devices)
    if ($devices.Count -ne 2) { Fail "the member has $($devices.Count) devices" }
    $old = @($devices | Where-Object { -not $_.PSObject.Properties["current"] -or -not $_.current })[0]
    $started = Get-Date
    Invoke-Api $fresh DELETE "/api/dens/$denID/devices/$($old.key_id)" | Out-Null
    $out = Wait-Out $member "revoked" $started
    if ($out.Reason -ne "This device was signed out of this den. Sign in again with your den password.") {
        Fail "instance second was told: '$($out.Reason)'"
    }
    if ($out.Took -gt 5000) { Fail "signing out took $($out.Took) ms to reach instance second" }
    Approve-SignIn $member $fresh $denID "new bob password" -OldFirst
    Wait-Connected $member 0 | Out-Null
    Write-Host "Instance second was signed out within $($out.Took) ms, and signed in again with fresh's approval, typed there first."

    Step "ban the member"
    $started = Get-Date
    Invoke-Api $owner POST "/api/dens/$denID/members/$bob/remove" @{ ban = $true } | Out-Null
    $out = Wait-Out $member "removed" $started
    if ($out.Reason -ne "You were banned from this den.") { Fail "after $($out.Took) ms the member was told: '$($out.Reason)'" }
    if ($out.Took -gt 5000) { Fail "the ban took $($out.Took) ms to reach the member" }
    $freshOut = Wait-Out $fresh "removed" $started
    if ($freshOut.Reason -ne "You were banned from this den.") { Fail "instance fresh was told: '$($freshOut.Reason)'" }
    $cached = (Invoke-Api $member GET "/api/settings").cacheUsed
    if ($cached -ne 0) { Fail "the banned member's cache still holds $cached bytes" }
    Write-Host "The ban emptied the member's cache of the den."
    Write-Host "The ban closed the member's connections within $($out.Took) ms."
    $invite = (Invoke-Api $owner POST "/api/dens/$denID/invites" @{ expires_in = 3600; max_uses = 1 }).invite
    $refused = Invoke-Refused $member "/api/dens/join" @{ invite = $invite; username = "bob"; display_name = "Bob"; password = "bob password" }
    if ($refused -notmatch "banned") { Fail "rejoining after the ban: $refused" }
    Write-Host "The banned member can't come back as bob."

    # The den's machine has the last word on who owns it.
    Step "hand the den on with an owner invite from its machine"
    $saved = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        $output = "local password" | & $Dens den owner-invite --password-stdin 2>&1
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $saved
    }
    $lines = @(@($output) | ForEach-Object { "$_" })
    if ($code -ne 0) { Fail "dens den owner-invite exited with ${code}: $($lines -join ' ')" }
    $ownerInvite = @($lines | Where-Object { $_ -like "dens1:*" })
    if ($ownerInvite.Count -ne 1) { Fail "dens den owner-invite printed: $($lines -join ' ')" }
    $joined = Invoke-Api $member POST "/api/dens/join" @{
        invite = $ownerInvite[0]; username = "carol"; display_name = "Carol"; password = "carol password"
    }
    if ($joined.den.role -ne "owner") { Fail "the owner invite joined carol as $($joined.den.role)" }
    Wait-Value {
        $dens = @((Invoke-Api $owner GET "/api/dens").dens)
        if ($dens.Count -eq 1 -and $dens[0].role -eq "moderator") { $true }
    } "the owner before to be a moderator" | Out-Null
    Write-Host "Whoever redeemed the owner invite owns the den, and the owner before them is a moderator."
    $passed = $true
} catch {
    Write-Host ""
    Write-Host $_.Exception.Message
    Show-Diagnostics
} finally {
    if ($passed -or -not $KeepOnFailure) {
        Remove-Setup
    } else {
        Write-Host ""
        Write-Host "Kept the failed setup (-KeepOnFailure). The hosts file and certificate store still hold den.test's entries."
    }
}

Write-Host ""
if ($passed) {
    Write-Host "Windows den e2e: PASSED"
    exit 0
}
Write-Host "Windows den e2e: FAILED"
exit 1
