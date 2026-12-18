# Host-independent deployment

The host runs a Docker engine with Linux containers and Docker Compose. The stack uses named volumes, container health checks and restart policies. The same Compose definition applies to Docker Engine on Linux and the Linux container engine on Windows or macOS. Host boot and sleep determine when the engine is available. Compose resumes containers when the engine is running.

## Configure and start

1. Supply a verified website image in `CBELL_WEBSITE_IMAGE` in a project `.env` file. Prefer an immutable registry digest. The current release must be available for the destination CPU before moving it. Use `docker buildx imagetools inspect` to check release manifests. Build and verify `linux/amd64` and `linux/arm64` as required. MongoDB and the optional connector pins already have both variants.
2. Copy `website.env.example` to `website.env` and replace the sample values. For a migration, carry forward the existing JWT secret and base64-encoded 32-byte federation secret. Match existing enabled features and integration settings. Keep this file private. The defaults shown in the example hold external delivery and disk features for initial validation.
3. Use a distinct project name if this is a candidate or recovery target. Validate configuration with `docker compose config --quiet`. Start only the database and volume initializer first.

```sh
docker compose up -d --wait mongo
docker compose run --rm prepare-storage
docker compose exec mongo mongosh mongodb://127.0.0.1:27017/christopherbell
```

4. Restore and verify a logical MongoDB archive and the coordinated file data from the same checkpoint. Use the production runbook for inventory comparison. Retain the original domain migration ledger. For a production move, keep the old writer stopped and fenced before admitting this one.
5. Record the new ownership against the exact image. This operator command atomically replaces the local marker. The local marker does not coordinate a different Compose host. The operator must verify the previous host is fenced first.

```sh
docker compose run --rm writer-control 'umask 022; test -n "$GIT_COMMIT"; printf "linux %s\n" "$GIT_COMMIT" > /control/.owner-next; sync -f /control/.owner-next; mv -f /control/.owner-next /control/owner; sync -f /control'
docker compose up -d --wait website
```

6. Verify `http://127.0.0.1:18085/actuator/health/readiness` and `/actuator/info`. Change the loopback port with `CBELL_HTTP_PORT`. MongoDB has no published port. Its shell runs through `docker compose exec`.

## Enable public ingress

For Cloudflare, configure the intended tunnel hostname to use `http://mongo:8080` as the origin in this project's Docker network. The website shares MongoDB's network namespace. Keep the existing connector serving until the destination is ready. Verify which origin is active, then stop the old connector before starting this one. Place the token in a private `tunnel.env` file as `TUNNEL_TOKEN` and run `docker compose --profile ingress up -d --wait`. Verify the public build identity. Use the loopback origin when operating without Cloudflare.

## Maintain and move the stack

- `docker compose ps` shows service health. `docker compose logs --tail=100 website` shows startup output. Treat raw logs as private.
- `docker compose stop website` holds the local writer during maintenance. For a move, also remove its ownership marker before letting either host reboot or reconcile. Confirm the old writer stays stopped before transferring ownership. Keep the MongoDB data volume available for backup. Avoid removing project volumes during normal operations.
- Transfer a verified logical archive, canonical inventory, and the coordinated files from `website-state`. Re-encrypt Windows DPAPI archives on the original Windows machine with a portable recovery format before transferring. Carry forward the protected application settings and keys separately from the source repository.
- Keep the existing Linux deployment in service until this package passes the destination checks. The legacy ingress uses Windows forwarding. The Linux live override joins the connector to the MongoDB network namespace for the existing loopback origin. This package's connector path is independent of that setup.
- This package covers the baseline site with Command Center disabled. Optional Music tools and the Shared Folder media worker require separately verified images, permissions and end-to-end checks on the destination architecture before enabling them.

## Verification to date

An isolated Linux amd64 Compose run used synthetic MongoDB data and the exact site image for `b89095146f7a6e2c97243ae5e18a7d9a06bff0dd`. The website refused to start before the ownership marker was written. After admission, readiness and the homepage passed, and the build endpoint matched the image revision. The optional Cloudflare profile and native Apple silicon runtime still need verification. Public production traffic continues to use its existing ingress.

See the [Linux production runbook](../../../docs/operations/linux-production.md) for database access, guarded changes, backups, and recovery.
