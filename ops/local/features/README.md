# Browser feature map

Run from a clean, committed site checkout in PowerShell. Use Python 3.11 or later, local Chrome, and the normal candidate launcher prerequisites.
Set $builder to the Builder checkout and $tools to the verified, pinned media tools root.
Use fresh scratch storage outside Git. Do not share screenshots or state files.

```powershell
$work = New-Item -ItemType Directory (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
$runner = Join-Path $builder '.agents/skills/verify-local-app/scripts/verify_features.py'
$map = 'ops/local/features/map.json'
python $runner list --map $map
python -m venv "$work/venv"
$python = "$work/venv/Scripts/python.exe"
& $python -m pip install -r ops/local/features/requirements.txt
& $python -B -m unittest discover -s ops/local/features
./ops/local/Invoke-Gradle.ps1 :website:jsTest :website:bootJar
$state = "$work/state.json"
./ops/local/Start-Candidate.ps1 -StateFile $state -WithTestAdministrator -EnableSharedFolder -EnableMusic -MusicMediaToolsRoot $tools
try {
    python $runner run --map $map --checkout . --seed 42 --evidence "$work/full.jsonl" -- $python -B ops/local/features/driver.py --state $state --artifacts "$work/screens"
    if ($LASTEXITCODE) { throw 'Feature verification failed' }
} finally {
    ./ops/local/Stop-Candidate.ps1 -StateFile $state
}
```

For a focused run, add `--feature Survive` before `--evidence`. Use a new evidence file each time.
The seed controls case order. Each case uses fresh sessions and random fixture names.
The driver checks the launcher state, test profile, listener ownership, live database connection and running build before signing in.
Use only state files from your own current launcher. The runner reports the failed step and source line without printing form data.

Add a workflow to workflows.py and CASES. Add a matching case in map.json.
Keep literal view paths in reachable functions. The drift test checks literal Java view mappings and treats trailing slashes as aliases.
It does not prove every action on a page. Content pages have smoke checks. Music uses an empty library.
Survive covers field selection and party membership. External providers, media processing and combat balance are outside this suite.
