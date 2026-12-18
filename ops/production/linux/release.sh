#!/usr/bin/env bash
# Installed from reviewed sources. stdout is a private protocol with Deploy.ps1.
set -euo pipefail
umask 077
exec 3>&1 >&2
# Keep the acknowledgement channel separate from child processes.
exec 4<&0 </dev/null
tools=$(cd "$(dirname "$0")" && pwd)
revision=$1
image=$2
mode=${3:-release}
[[ $revision =~ ^[a-f0-9]{40}$ ]]
[[ $image =~ ^ghcr\.io/azurras/christopherbell\.dev@sha256:[a-f0-9]{64}$ ]]
[[ $mode == release || $mode == rollback ]]
cd /srv/christopherbell
exec 9>control/release.lock
flock -n 9
[[ ! -e control/paused ]]
if [[ $mode == release ]]; then [[ ! -e control/pending ]]; fi
site=christopherbell-production-website-1
mongo=christopherbell-production-mongo-1
old=$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$site")
prior=$(docker inspect -f '{{.Config.Image}}' "$site")
[[ $old =~ ^[a-f0-9]{40}$ && $(cat control/owner) == "linux $old" ]]
check_site() {
    curl -fsS --max-time 10 http://127.0.0.1:18085/actuator/health/readiness | grep -q '"UP"'
    curl -fsS --max-time 10 http://127.0.0.1:18085/actuator/info | grep -Fq "0.0.0-dev.$1"
}
if [[ $mode == rollback ]]; then
    [[ $(cat control/previous) == "$revision $image" && $revision != "$old" ]]
    if [[ -e control/pending ]]; then
        [[ $(cat control/pending) == "$old $prior" ]]
    fi
    [[ $(docker inspect -f '{{.State.Health.Status}}' "$mongo") == healthy ]]
else
    check_site "$old"
fi
if [[ $old == "$revision" ]]; then
    [[ $prior == "$image" ]]
    echo current >&3
    exit 0
fi
for path in data shared private music logs control config; do
    [[ -d $path && ! -L $path ]]
done
[[ -s data/WiredTiger && $(stat -c %s config/federation-key-encryption-secret.bin) == 32 ]]
[[ $(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data/db"}}{{.Source}}{{end}}{{end}}' "$mongo") == "$PWD/data" ]]
[[ $(df -Pm . | awk 'NR==2 {print $4}') -gt 4096 ]]
timeout 300 docker pull "$image"
[[ $(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image") == "$revision" ]]
docker run --rm --network none --entrypoint sh "$image" -ec 'test "$GIT_COMMIT" = "$1" && test "$(id -u)" = 10001' sh "$revision"
scratch=$(mktemp -d "$PWD/releases/check.XXXXXXXX")
resume=false
legacy=false
if systemctl is-enabled --quiet christopherbell-website.service; then legacy=true; fi
cleanup() {
    rm -rf -- "$scratch"
    if $resume; then
        mv control/held control/owner
        if $legacy; then
            systemctl enable --now christopherbell-website.service
        else
            docker start "$site"
        fi
        mv control/pending control/failed
    fi
}
trap cleanup EXIT
cat config/website.env > "$scratch/settings"
printf '\nAPP_FEDERATION_KEY_ENCRYPTION_SECRET=%s\n' "$(base64 -w0 config/federation-key-encryption-secret.bin)" >> "$scratch/settings"
printf 'CBELL_WEBSITE_IMAGE=%s\nCBELL_DATA=./data\nCBELL_CONTROL=./control\nCBELL_SETTINGS=./config/release.env\n' "$image" > "$scratch/next.env"
stack=(docker compose -p christopherbell-production --project-directory "$PWD" --env-file "$scratch/next.env" -f "$tools/compose.yaml" -f "$tools/live.yaml")
if [[ -s tunnel.env ]]; then stack+=(--profile ingress); fi
CBELL_SETTINGS="$scratch/settings" "${stack[@]}" config --quiet
if [[ -e control/pending ]]; then cp control/pending control/failed-admission; fi
echo "$revision $image" > control/pending
sync -f control
mv control/owner control/held
sync -f control
if $legacy; then
    systemctl disable --now christopherbell-website.service
else
    docker stop -t 45 "$site"
fi
[[ $(docker inspect -f '{{.State.Running}}' "$site") == false ]]
docker start "$mongo"
for attempt in {1..30}; do
    if [[ $(docker inspect -f '{{.State.Health.Status}}' "$mongo") == healthy ]]; then break; fi
    sleep 1
done
[[ $(docker inspect -f '{{.State.Health.Status}}' "$mongo") == healthy ]]
timeout 300 bash "$tools/backup.sh" "$mongo" "$scratch"
if [[ $mode == release ]]; then resume=true; fi
printf '%s %s\n' "$old" "$prior" > "$scratch/release"
mkdir "$scratch/stack"
cp "$tools"/{live,compose}.yaml "$scratch/stack/"
if [[ -s tunnel.env ]]; then cp tunnel.env "$scratch/stack/"; fi
tar -czf "$scratch/checkpoint.tgz" config shared private music control compose.yaml website.yaml website-start.sh \
    -C "$scratch" stack db.gz source.json release
bytes=$(stat -c %s "$scratch/checkpoint.tgz")
[[ $bytes -gt 0 && $bytes -le 268435456 ]]
hash=$(sha256sum "$scratch/checkpoint.tgz" | cut -d' ' -f1)
printf 'backup %s %s\n' "$bytes" "$hash" >&3
cat "$scratch/checkpoint.tgz" >&3
read -r -t 180 ack <&4
[[ $ack == "$hash" ]]
resume=false
cp "$scratch/release" control/previous
mv "$scratch/settings" config/release.env
mv "$scratch/next.env" control/current.env
ln -s "$PWD/control/current.env" "$scratch/next.env"
printf 'linux %s\n' "$revision" > control/next
chmod 444 control/next
mv control/next control/owner
sync -f control
"${stack[@]}" up -d --wait --wait-timeout 180
check_site "$revision"
echo ready >&3
read -r -t 180 ack <&4
[[ $ack == "$revision" ]]
if [[ $mode == rollback ]]; then touch control/paused; fi
mv control/pending control/current
sync -f control
echo complete >&3
