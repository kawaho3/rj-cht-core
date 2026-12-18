#!/usr/bin/env bash
# Disposable mTLS and HTTPS rehearsal from the dedicated archive PR. Use synthetic data only.
set -euo pipefail
umask 077
root=$(mktemp -d)
export RJ_PHI_TENANT_ID=ci
export RJ_PHI_CLIENT="$root/client" RJ_PHI_KEYS="$root/server" RJ_PHI_STORE="$root/archive"
mkdir "$RJ_PHI_CLIENT" "$RJ_PHI_KEYS" "$RJ_PHI_STORE"
export COUCHDB_USER=admin
COUCHDB_PASSWORD=$(openssl rand -hex 24)
COUCHDB_SECRET=$(openssl rand -hex 24)
export COUCHDB_PASSWORD COUCHDB_SECRET
project="archive-$(openssl rand -hex 8)"
compose() {
  docker compose -p "$project" --env-file /dev/null -f docker-compose.local.yml -f docker-compose.phi.yml "$@"
}
cleanup() {
  compose down --volumes --timeout 5
  sudo chown -R "$(id -u):$(id -g)" "$RJ_PHI_KEYS" "$RJ_PHI_STORE"
  rm -rf -- "$root"
}
trap cleanup EXIT
for side in client server; do
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
    -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' \
    -keyout "$root/$side/$side.key" -out "$root/$side/$side.crt" 2>/dev/null
done
cp "$RJ_PHI_CLIENT/client.crt" "$RJ_PHI_KEYS/client-ca.crt"
cp "$RJ_PHI_KEYS/server.crt" "$RJ_PHI_CLIENT/grpc-ca.crt"
openssl rand 32 > "$RJ_PHI_KEYS/audit.key"
openssl genpkey -algorithm Ed25519 -out "$RJ_PHI_CLIENT/test-attestor.key"
openssl pkey -in "$RJ_PHI_CLIENT/test-attestor.key" -pubout -out "$RJ_PHI_KEYS/r08.pub"
# Only the two new server mounts belong to the API image's unprivileged user.
sudo chown -R 1000:1000 "$RJ_PHI_KEYS" "$RJ_PHI_STORE"
wait_for_archive_api() {
  curl -fsS --retry 30 --retry-all-errors --retry-delay 2 --max-time 10 \
    http://127.0.0.1:8080/api/v2/monitoring -H 'Accept: application/json' | jq -e '.version.couchdb' >/dev/null
}
compose up -d --build --wait --wait-timeout 420
wait_for_archive_api
compose exec -T nginx cat /etc/nginx/private/cert.pem > "$RJ_PHI_CLIENT/https-ca.crt"
node scripts/phi/verify-instance.js
compose restart api
wait_for_archive_api
node scripts/phi/verify-instance.js --after-restart
compose exec -T api sh -ec 'cd /var/lib/rj-phi/ci && sha256sum --check --quiet -' < "$RJ_PHI_CLIENT/expected"
test "$(compose exec -T api find /var/lib/rj-phi/ci -mindepth 1 -maxdepth 1 -printf . | wc -c)" -eq 100
echo "Verified all 100 stored files with no partial files left."
