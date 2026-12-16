# Windows, JDK 17+ and the Android 36 platform / 36.0.0 build tools.
# First build only: .\android\build.ps1 -InitializeSigning
# Further builds:   .\android\build.ps1
param(
    [string]$Sdk = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }),
    [string]$Jdk = $env:JAVA_HOME,
    [string]$SigningDir = $env:PIXELLOCK_SIGNING_DIR,
    [switch]$InitializeSigning
)
$ErrorActionPreference = 'Stop'
if (!$Sdk -or !$Jdk -or !$SigningDir) {
    throw 'Set ANDROID_HOME, JAVA_HOME and PIXELLOCK_SIGNING_DIR or pass -Sdk, -Jdk and -SigningDir. See HANDOVER.md.'
}
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $Sdk 'build-tools\36.0.0'
$platform = Join-Path $Sdk 'platforms\android-36\android.jar'
$java = Join-Path $Jdk 'bin\java.exe'
$aapt = Join-Path $tools 'aapt2.exe'
$zipalign = Join-Path $tools 'zipalign.exe'
$signer = Join-Path $tools 'lib\apksigner.jar'
$store = Join-Path $SigningDir 'pixellock.p12'
$secret = Join-Path $SigningDir 'password.dpapi'
$manifest = Join-Path $PSScriptRoot 'AndroidManifest.xml'
[xml]$xml = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8
$version = $xml.manifest.GetAttribute('versionName','http://schemas.android.com/apk/res/android')
if ($version -notmatch '^\d+\.\d+\.\d+$' -or $xml.manifest.package -ne 'local.pixellock.mobile') {
    throw 'Unexpected Android package name or version.'
}
$dist = Join-Path $root 'dist'
$output = Join-Path $dist "PixelLock-Android-$version.apk"
$work = Join-Path $root ('test-output\android-' + [Guid]::NewGuid().ToString('N'))
$classes = Join-Path $work 'classes'
$generated = Join-Path $work 'generated'
$dex = Join-Path $work 'dex'
$resources = Join-Path $work 'resources.zip'
$unsigned = Join-Path $work 'unsigned.apk'
$aligned = Join-Path $work 'aligned.apk'
$signed = Join-Path $work 'signed.apk'

function Invoke-ApkTool([string]$Executable) {
    & $Executable @args
    if ($LASTEXITCODE -ne 0) { throw "Failed: $Executable ($LASTEXITCODE)" }
}

function Initialize-PixelLockKey {
    if (Test-Path -LiteralPath $SigningDir) { throw "Refusing to replace signing directory $SigningDir" }
    $folder = New-Item -ItemType Directory -Path $SigningDir
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = Get-Acl -LiteralPath $folder.FullName
    $acl.SetAccessRuleProtection($true,$false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
    Set-Acl -LiteralPath $folder.FullName -AclObject $acl

    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $env:PIXELLOCK_APK_PASSWORD = [Convert]::ToBase64String($bytes)
    $protected = ConvertTo-SecureString -String $env:PIXELLOCK_APK_PASSWORD -AsPlainText -Force
    ConvertFrom-SecureString -SecureString $protected | Set-Content -LiteralPath $secret -Encoding Ascii
    Invoke-ApkTool (Join-Path $Jdk 'bin\keytool.exe') '-J-Duser.language=en' -genkeypair -alias pixellock -keystore $store -storetype PKCS12 -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=PixelLock' '-storepass:env' PIXELLOCK_APK_PASSWORD
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$oldTemp = $env:TEMP
$oldTmp = $env:TMP
$oldPassword = $env:PIXELLOCK_APK_PASSWORD
try {
    foreach ($path in @($dist,$classes,$generated,$dex)) {
        [void](New-Item -ItemType Directory -Path $path -Force)
    }
    $env:TEMP = $work
    $env:TMP = $work

    # Stage only the mobile UI and shared editor modules. Never copy a profile,
    # the signing keys, Electron code, or desktop test fixtures into the APK.
    $files = @('LICENSE', 'mobile/index.html', 'mobile/mobile.css', 'mobile/bridge.js',
        'mobile/touch.js', 'mobile/paint.js', 'mobile/app.js', 'mobile/layer-panel.js', 'mobile/layer-panel.css',
        'assets/mark.svg', 'js/board.js', 'js/brush-picker.js', 'js/blend-help.js')
    foreach ($module in 'masks','composite','png','imaging','patch','alignment','align-worker','api-settings','icons','demo',
        'smart-mask','move-raster','layers','object-move') {
        $files += "js/$module.js"
    }
    $page = Get-Content -LiteralPath (Join-Path $root 'mobile/index.html') -Raw -Encoding UTF8
    foreach ($link in [regex]::Matches($page, '(?:src|href)="([^"]+)"')) {
        $ref = $link.Groups[1].Value
        $asset = if ($ref.StartsWith('../')) { $ref.Substring(3) } else { 'mobile/' + $ref }
        if ($asset -cnotin $files) { throw "Mobile UI references an asset not in the APK: $ref" }
    }
    foreach ($file in $files) {
        if (!(Test-Path -LiteralPath (Join-Path $root $file) -PathType Leaf)) { throw "Missing APK asset: $file" }
    }
    Invoke-ApkTool $aapt compile --dir (Join-Path $PSScriptRoot 'res') -o $resources
    Invoke-ApkTool $aapt link -I $platform --manifest $manifest --min-sdk-version 26 --target-sdk-version 36 --java $generated -o $unsigned $resources
    $sources = @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'src'),$generated -Filter '*.java' -Recurse -File | ForEach-Object { $_.FullName })
    $boot = $platform + ';' + (Join-Path $tools 'core-lambda-stubs.jar')
    $jar = Join-Path $work 'program.jar'
    Invoke-ApkTool (Join-Path $Jdk 'bin\javac.exe') '-J-Duser.language=en' -encoding UTF-8 -source 8 -target 8 '-Xlint:-options' -bootclasspath $boot -d $classes @sources
    Invoke-ApkTool (Join-Path $Jdk 'bin\jar.exe') cf $jar -C $classes .
    Invoke-ApkTool $java -cp (Join-Path $tools 'lib\d8.jar') com.android.tools.r8.D8 --release --min-api 26 --lib $platform --output $dex $jar
    $zip = [IO.Compression.ZipFile]::Open($unsigned, [IO.Compression.ZipArchiveMode]::Update)
    try {
        # Use forward slashes explicitly. Windows aapt2 -A can insert backslashes
        # in nested asset paths, making them unreadable via Android AssetManager.
        foreach ($file in $files) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $root $file),('assets/' + $file))
        }
        foreach ($entry in (Get-ChildItem -LiteralPath $dex -Filter 'classes*.dex' -File)) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$entry.FullName,$entry.Name,[IO.Compression.CompressionLevel]::NoCompression)
        }
        if (!$zip.GetEntry('classes.dex')) { throw 'DEX compilation produced no output.' }
        # Keep the signed APK independent of checkout and compilation timestamps.
        foreach ($entry in $zip.Entries) {
            $entry.LastWriteTime = [DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
        }
    } finally { $zip.Dispose() }
    Invoke-ApkTool $zipalign -P 16 4 $unsigned $aligned

    if ($InitializeSigning) { Initialize-PixelLockKey }
    if (!(Test-Path -LiteralPath $store) -or !(Test-Path -LiteralPath $secret)) {
        throw 'No signing key. Use -InitializeSigning only for a new installation identity.'
    }
    $password = ConvertTo-SecureString -String (Get-Content -LiteralPath $secret -Raw).Trim()
    $env:PIXELLOCK_APK_PASSWORD = [Net.NetworkCredential]::new('', $password).Password
    Invoke-ApkTool $java -jar $signer sign --ks $store --ks-key-alias pixellock --ks-pass env:PIXELLOCK_APK_PASSWORD --v4-signing-enabled false --out $signed $aligned
    $env:PIXELLOCK_APK_PASSWORD = $oldPassword
    Invoke-ApkTool $zipalign -c -P 16 4 $signed
    Invoke-ApkTool $java -jar $signer verify --verbose --print-certs $signed
    Copy-Item -LiteralPath $signed -Destination $output -Force
    Get-FileHash -LiteralPath $output -Algorithm SHA256 | Format-List Path,Hash
} finally {
    $env:PIXELLOCK_APK_PASSWORD = $oldPassword
    $env:TEMP = $oldTemp
    $env:TMP = $oldTmp
    if (Test-Path -LiteralPath $work) {
        $resolved = (Resolve-Path -LiteralPath $work).Path
        if ((Split-Path -Parent $resolved) -eq (Join-Path $root 'test-output') -and
            (Split-Path -Leaf $resolved) -match '^android-[0-9a-f]{32}$') {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}
