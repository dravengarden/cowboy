#!/usr/bin/env bash
# Losslessly migrate an OVH named Antigravity account from cowboy-account-sandbox
# (ext4 loop image `home.img` + `account_sandbox: true`) to direct worker-unit
# execution (`providers/antigravity/native/home` + `account_sandbox: false`).
#
# Dry-run by default. Pass `--apply` (as root during the OVH maintenance window
# with zero live Antigravity / `cga-*` units) to copy `.gemini/antigravity-cli/`,
# SHA-256 verify every file, and atomically update `profile.json`.
# `home.img` is mounted strictly read-only (`ro,loop,noload`) and left untouched
# for instant rollback.
set -euo pipefail

APPLY=0
FORCE_OVERWRITE=0
IMPORT_DISPOSITION_ONLY=0
SERVICE_ID=""
ACCOUNT_ID=""
DAEMON_KEY=""
GENERATION=""
STATE_ROOT="/home/ubuntu/.local/state/cowboy-machine"
SANDBOX_ROOT="/var/lib/cowboy-account-sandbox"
OWNER="ubuntu:ubuntu"

usage() {
  cat <<'EOF'
Usage: ovh-antigravity-migrate-home.sh --service-id <id> --account-id <uuid> [options]

Options:
  --service-id <id>      Cowboy Service ID (e.g. svc-...)
  --account-id <uuid>    Named Provider account UUID
  --daemon-key <hex16>   Expected account-sandbox daemon key (derived & cross-checked if given)
  --generation <N>       Native profile generation number (default: latest numeric generation)
  --state-root <dir>     Machine state root (default: /home/ubuntu/.local/state/cowboy-machine)
  --sandbox-root <dir>   account-sandbox data root (default: /var/lib/cowboy-account-sandbox)
  --owner <user:group>   Ownership for native/home and profile.json (default: ubuntu:ubuntu)
  --apply                Perform the migration (default is dry-run with zero mutations)
  --force-overwrite      Move any existing native/home aside and re-copy from home.img
  --import-disposition-only
                         Only export legacy root-owned fence/disposition metadata into
                         provider-auth/account-controls/<account>/antigravity.json
  -h, --help             Show this help
EOF
}

die() {
  echo "error: $*" >&2
  exit 1
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1; shift ;;
    --force-overwrite) FORCE_OVERWRITE=1; shift ;;
    --import-disposition-only) IMPORT_DISPOSITION_ONLY=1; shift ;;
    --service-id) [ "$#" -ge 2 ] || die "--service-id requires a value"; SERVICE_ID="$2"; shift 2 ;;
    --account-id) [ "$#" -ge 2 ] || die "--account-id requires a value"; ACCOUNT_ID="$2"; shift 2 ;;
    --daemon-key) [ "$#" -ge 2 ] || die "--daemon-key requires a value"; DAEMON_KEY="$2"; shift 2 ;;
    --generation) [ "$#" -ge 2 ] || die "--generation requires a value"; GENERATION="$2"; shift 2 ;;
    --state-root) [ "$#" -ge 2 ] || die "--state-root requires a value"; STATE_ROOT="$2"; shift 2 ;;
    --sandbox-root) [ "$#" -ge 2 ] || die "--sandbox-root requires a value"; SANDBOX_ROOT="$2"; shift 2 ;;
    --owner) [ "$#" -ge 2 ] || die "--owner requires a value"; OWNER="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ -n "$SERVICE_ID" ] || die "--service-id is required"
[ -n "$ACCOUNT_ID" ] || die "--account-id is required"
[[ "$SERVICE_ID" =~ ^[A-Za-z0-9._-]+$ ]] || die "unsafe --service-id: $SERVICE_ID"
[[ "$ACCOUNT_ID" =~ ^[0-9a-fA-F-]+$ ]] || die "unsafe --account-id: $ACCOUNT_ID"
[[ "$OWNER" =~ ^[A-Za-z0-9._-]+:[A-Za-z0-9._-]+$ ]] || die "unsafe --owner: $OWNER"

command -v python3 >/dev/null 2>&1 || die "python3 is required"

DERIVED_KEY="$(python3 - "$SERVICE_ID" "$ACCOUNT_ID" <<'PY'
import hashlib, sys
service_id, account_id = sys.argv[1], sys.argv[2]
h = hashlib.sha256()
h.update(b"cowboy-account-v1\x00")
h.update(service_id.encode("utf-8"))
h.update(b"\x00")
h.update(account_id.encode("utf-8"))
print(h.hexdigest()[:16])
PY
)"

if [ -n "$DAEMON_KEY" ]; then
  [[ "$DAEMON_KEY" =~ ^[0-9a-f]{16}$ ]] || die "unsafe --daemon-key: $DAEMON_KEY"
  if [ "$DAEMON_KEY" != "$DERIVED_KEY" ]; then
    die "--daemon-key ($DAEMON_KEY) does not match derived key ($DERIVED_KEY) for service=$SERVICE_ID account=$ACCOUNT_ID"
  fi
else
  DAEMON_KEY="$DERIVED_KEY"
fi

NATIVE_ROOT="${STATE_ROOT}/services/${SERVICE_ID}/provider-auth/accounts/${ACCOUNT_ID}/providers/antigravity/native"
AUTH_BASE="${STATE_ROOT}/services/${SERVICE_ID}/provider-auth"
CONTROL_DIR="${AUTH_BASE}/account-controls/${ACCOUNT_ID}"
CONTROL_JSON="${CONTROL_DIR}/antigravity.json"

require_offline_for_disposition_import() {
  if command -v systemctl >/dev/null 2>&1; then
    for unit in cowboy-account-sandbox.socket cowboy-account-sandbox.service; do
      if systemctl is-active --quiet "$unit" 2>/dev/null; then
        die "refusing disposition import while $unit is active; stop it first"
      fi
    done
  fi
  # Enforce exclusive offline access against the Machine's account-control writer
  # (never overwrite a concurrently confirmed Stop or removal tombstone).
  if pgrep -fa "cowboy-machine.*--service-id[= ]${SERVICE_ID}" >/dev/null 2>&1; then
    die "refusing disposition import while cowboy-machine for ${SERVICE_ID} is running; stop cowboy-machine first"
  fi
}

import_legacy_disposition() {
  local migrated_gen="${1:-}"
  [ "$(id -u)" -eq 0 ] || die "privileged disposition import requires root"
  require_offline_for_disposition_import
  # Read legacy root-owned files through verified O_NOFOLLOW descriptors as root,
  # then permanently drop privileges to OWNER before opening or mutating any path
  # inside Machine-owned STATE_ROOT (R3-H1/H5/M5).
  python3 - "$SANDBOX_ROOT" "$DAEMON_KEY" "$STATE_ROOT" "$SERVICE_ID" "$ACCOUNT_ID" "$OWNER" "$migrated_gen" <<'PY'
import errno, grp, json, os, pwd, secrets, stat, sys

sandbox_root, daemon_key, state_root, service_id, account_id, owner_spec, migrated_gen_arg = sys.argv[1:8]
user_name, group_name = owner_spec.split(":", 1)
uid = pwd.getpwnam(user_name).pw_uid
gid = grp.getgrnam(group_name).gr_gid

DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)
FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)

def open_dir_step(parent_fd, name, create_mode=None):
    try:
        return os.open(name, DIR_FLAGS, dir_fd=parent_fd)
    except FileNotFoundError:
        if create_mode is None:
            return None
        os.mkdir(name, create_mode, dir_fd=parent_fd)
        return os.open(name, DIR_FLAGS, dir_fd=parent_fd)

def open_abs_dir_nofollow(path):
    parts = [p for p in os.path.normpath(path).split(os.sep) if p]
    fd = os.open("/", DIR_FLAGS)
    for part in parts:
        nxt = open_dir_step(fd, part)
        os.close(fd)
        if nxt is None:
            raise SystemExit(f"missing directory while traversing {path}: {part}")
        fd = nxt
    return fd

def read_json_rel(dir_fd, name, max_bytes=65536):
    try:
        fd = os.open(name, FILE_FLAGS, dir_fd=dir_fd)
    except FileNotFoundError:
        return None
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            raise SystemExit(f"unsafe non-regular file: {name}")
        if st.st_size > max_bytes:
            raise SystemExit(f"file exceeds size limit: {name}")
        with os.fdopen(fd, "rb") as fh:
            fd = None
            return json.loads(fh.read().decode("utf-8"))
    finally:
        if fd is not None:
            os.close(fd)

# Phase 1 (root): read legacy root-owned metadata via O_NOFOLLOW descriptors.
legacy_docs = []
sb_fd = open_abs_dir_nofollow(sandbox_root)
try:
    sb_st = os.fstat(sb_fd)
    if sb_st.st_uid != 0:
        raise SystemExit(f"sandbox root is not owned by root: {sandbox_root}")
    accounts_fd = open_dir_step(sb_fd, "accounts")
    if accounts_fd is not None:
        try:
            acct_fd = open_dir_step(accounts_fd, daemon_key)
            if acct_fd is not None:
                try:
                    doc = read_json_rel(acct_fd, "meta.json")
                    if doc is not None:
                        legacy_docs.append(doc)
                finally:
                    os.close(acct_fd)
        finally:
            os.close(accounts_fd)
    fences_fd = open_dir_step(sb_fd, "fences")
    if fences_fd is not None:
        try:
            doc = read_json_rel(fences_fd, f"{daemon_key}.json")
            if doc is not None:
                legacy_docs.append(doc)
        finally:
            os.close(fences_fd)
finally:
    os.close(sb_fd)

record = {
    "schema": 1,
    "fence_epoch": 0,
    "fenced": False,
}
disposition = None
removal = None
for doc in legacy_docs:
    if doc.get("schema") not in (None, 1):
        raise SystemExit(f"unsupported legacy schema: {doc.get('schema')}")
    record["fence_epoch"] = max(record["fence_epoch"], int(doc.get("fence_epoch") or 0))
    if doc.get("fenced") is not None:
        record["fenced"] = True
    disp = doc.get("disposition")
    if isinstance(disp, dict):
        rev = int(disp["revision"])
        if disposition is None or rev > int(disposition["revision"]):
            disposition = {
                "revision": rev,
                "operation_id": str(disp["operation_id"]),
                "action": str(disp["action"]),
            }
    rem = doc.get("removal")
    if isinstance(rem, dict) and rem.get("operation_id"):
        removal = {
            "operation_id": str(rem["operation_id"]),
            "direct_home_removed": False,
            "home_removed": False,
            "user_removed": False,
        }
        record["fenced"] = True

# Phase 2 (Machine user): permanently drop root privileges before touching STATE_ROOT.
os.setgroups([])
os.setgid(gid)
os.setuid(uid)
if os.geteuid() == 0 or os.getuid() == 0:
    raise SystemExit("failed to drop root privileges before touching state root")

state_fd = open_abs_dir_nofollow(state_root)
services_fd = open_dir_step(state_fd, "services")
if services_fd is None:
    raise SystemExit("missing services directory under state root")
service_fd = open_dir_step(services_fd, service_id)
if service_fd is None:
    raise SystemExit(f"missing service directory: {service_id}")
auth_base_fd = open_dir_step(service_fd, "provider-auth", 0o700)
controls_fd = open_dir_step(auth_base_fd, "account-controls", 0o700)
account_dir_fd = open_dir_step(controls_fd, account_id, 0o700)

# Determine migrated generation for legacy supersession evidence (R3-M5):
# explicit argument (full migration) or highest direct (account_sandbox=false) generation.
superseded_before = int(migrated_gen_arg) if migrated_gen_arg else None
if superseded_before is None:
    cur = auth_base_fd
    opened_chain = []
    for seg in ("accounts", account_id, "providers", "antigravity", "native", "generations"):
        nxt = open_dir_step(cur, seg)
        if nxt is None:
            cur = None
            break
        opened_chain.append(nxt)
        cur = nxt
    try:
        if cur is not None:
            for entry in os.listdir(cur):
                if not entry.isdigit():
                    continue
                gfd = open_dir_step(cur, entry)
                if gfd is None:
                    continue
                try:
                    prof = read_json_rel(gfd, "profile.json")
                    if isinstance(prof, dict) and not prof.get("account_sandbox", False):
                        gnum = int(entry)
                        if superseded_before is None or gnum > superseded_before:
                            superseded_before = gnum
                finally:
                    os.close(gfd)
    finally:
        for fd in reversed(opened_chain):
            os.close(fd)

# Conservatively merge with any pre-existing direct account-controls record.
local = read_json_rel(account_dir_fd, "antigravity.json")
if isinstance(local, dict):
    record["fence_epoch"] = max(record["fence_epoch"], int(local.get("fence_epoch") or 0))
    if local.get("fenced"):
        record["fenced"] = True
    ld = local.get("disposition")
    if isinstance(ld, dict):
        if disposition is None or int(ld["revision"]) >= int(disposition["revision"]):
            disposition = ld
    lr = local.get("removal")
    if isinstance(lr, dict):
        removal = lr
        record["fenced"] = True
    ls = local.get("legacy_superseded_before_generation")
    if isinstance(ls, int):
        superseded_before = max(superseded_before or 0, ls)

if disposition is not None:
    record["disposition"] = disposition
if removal is not None:
    record["removal"] = removal
if superseded_before is not None and superseded_before > 0:
    record["legacy_superseded_before_generation"] = superseded_before

payload = (json.dumps(record, indent=2) + "\n").encode("utf-8")
tmp_name = f".antigravity.json.import.{os.getpid()}.{secrets.token_hex(8)}.tmp"
tmp_fd = os.open(
    tmp_name,
    os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0),
    0o600,
    dir_fd=account_dir_fd,
)
try:
    os.fchmod(tmp_fd, 0o600)
    view = memoryview(payload)
    while view:
        written = os.write(tmp_fd, view)
        view = view[written:]
    os.fsync(tmp_fd)
finally:
    os.close(tmp_fd)

try:
    os.replace(tmp_name, "antigravity.json", src_dir_fd=account_dir_fd, dst_dir_fd=account_dir_fd)
except Exception:
    try:
        os.unlink(tmp_name, dir_fd=account_dir_fd)
    except OSError:
        pass
    raise

for fd in (account_dir_fd, controls_fd, auth_base_fd, service_fd):
    os.fsync(fd)
for fd in (account_dir_fd, controls_fd, auth_base_fd, service_fd, services_fd, state_fd):
    os.close(fd)
PY
  echo "Imported legacy disposition: $CONTROL_JSON"
}

if [ "$IMPORT_DISPOSITION_ONLY" -eq 1 ]; then
  if [ "$APPLY" -eq 0 ]; then
    echo "Dry-run: would import legacy disposition for service=$SERVICE_ID account=$ACCOUNT_ID key=$DAEMON_KEY into $CONTROL_JSON"
    exit 0
  fi
  import_legacy_disposition
  exit 0
fi
GENS_DIR="${NATIVE_ROOT}/generations"
TARGET_HOME="${NATIVE_ROOT}/home"
HOME_IMG="${SANDBOX_ROOT}/accounts/${DAEMON_KEY}/home.img"

if [ -z "$GENERATION" ]; then
  [ -d "$GENS_DIR" ] || die "generations directory not found: $GENS_DIR"
  GENERATION="$(find "$GENS_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | grep -E '^[0-9]+$' | sort -n | tail -n 1 || true)"
  [ -n "$GENERATION" ] || die "no numeric generation directories found under $GENS_DIR"
fi
[[ "$GENERATION" =~ ^[0-9]+$ ]] || die "unsafe --generation: $GENERATION"

PROFILE_JSON="${GENS_DIR}/${GENERATION}/profile.json"
PROFILE_BACKUP="${GENS_DIR}/${GENERATION}/profile.json.pre-migration.bak"

echo "=== Antigravity home migration ==="
echo "Mode:          $([ "$APPLY" -eq 1 ] && echo APPLY || echo DRY-RUN)"
echo "Service ID:    $SERVICE_ID"
echo "Account ID:    $ACCOUNT_ID"
echo "Daemon key:    $DAEMON_KEY"
echo "Generation:    $GENERATION"
echo "Source image:  $HOME_IMG"
echo "Target home:   $TARGET_HOME"
echo "Profile JSON:  $PROFILE_JSON"
echo "Owner:         $OWNER"

[ -f "$HOME_IMG" ] || die "source image not found: $HOME_IMG"
[ -f "$PROFILE_JSON" ] || die "profile.json not found: $PROFILE_JSON"

CURRENT_SANDBOX_FLAG="$(python3 - "$PROFILE_JSON" <<'PY'
import json, sys
with open(sys.argv[1], "r", encoding="utf-8") as fh:
    data = json.load(fh)
print("true" if data.get("account_sandbox") else "false")
PY
)"
echo "profile.json account_sandbox: $CURRENT_SANDBOX_FLAG"

# Check for active cga-* units or Antigravity processes.
ACTIVE_UNITS=""
if command -v systemctl >/dev/null 2>&1; then
  ACTIVE_UNITS="$(systemctl list-units --type=service --state=running,activating --no-legend 'cga-*.service' 2>/dev/null | awk '{print $1}' || true)"
fi
ACTIVE_PROCS="$(pgrep -fa '(agy-proxy|provider_cli-antigravity/content/antigravity|cowboy-antigravity)' 2>/dev/null | grep -v 'ovh-antigravity-migrate-home\.sh' || true)"

if [ -n "$ACTIVE_UNITS" ]; then
  echo "WARNING: active cga-* units detected:" >&2
  echo "$ACTIVE_UNITS" >&2
  [ "$APPLY" -eq 0 ] || die "refusing --apply while cga-* units are active; stop Antigravity sessions first"
fi
if [ -n "$ACTIVE_PROCS" ]; then
  echo "WARNING: active Antigravity processes detected:" >&2
  echo "$ACTIVE_PROCS" >&2
  [ "$APPLY" -eq 0 ] || die "refusing --apply while Antigravity processes are running"
fi

ATTACHED_LOOPS=""
if command -v losetup >/dev/null 2>&1; then
  ATTACHED_LOOPS="$(losetup -j "$HOME_IMG" 2>/dev/null || true)"
fi
if [ -n "$ATTACHED_LOOPS" ]; then
  echo "WARNING: $HOME_IMG is currently loop-attached:" >&2
  echo "$ATTACHED_LOOPS" >&2
  [ "$APPLY" -eq 0 ] || die "refusing --apply while $HOME_IMG is mounted or loop-attached"
fi

if [ "$APPLY" -eq 1 ] && [ "$(id -u)" -ne 0 ]; then
  die "--apply must run as root (needed to mount home.img read-only and set ownership)"
fi

MNT=""
STAGE=""
cleanup() {
  if [ -n "$MNT" ] && mountpoint -q "$MNT" 2>/dev/null; then
    umount "$MNT" || true
  fi
  if [ -n "$MNT" ] && [ -d "$MNT" ]; then
    rmdir "$MNT" || true
  fi
  if [ -n "$STAGE" ] && [ -d "$STAGE" ]; then
    rm -rf "$STAGE" || true
  fi
}
trap cleanup EXIT

if [ "$(id -u)" -ne 0 ]; then
  echo "Dry-run note: run with sudo to mount $HOME_IMG read-only and inspect inner files."
  ls -lh "$HOME_IMG" "$PROFILE_JSON"
  exit 0
fi

MNT="$(mktemp -d /tmp/cowboy-agy-migrate-mnt.XXXXXX)"
mount -o ro,loop,noload "$HOME_IMG" "$MNT"

SRC_CLI="${MNT}/.gemini/antigravity-cli"
[ -d "$SRC_CLI" ] || die "expected directory missing in home.img: $SRC_CLI"
[ -f "${SRC_CLI}/antigravity-oauth-token" ] || die "missing OAuth token in home.img: ${SRC_CLI}/antigravity-oauth-token"
[ -f "${SRC_CLI}/installation_id" ] || die "missing installation_id in home.img: ${SRC_CLI}/installation_id"

echo "Source summary:"
du -sh "$SRC_CLI"
echo "  conversations/*.db count: $(find "${SRC_CLI}/conversations" -maxdepth 1 -type f -name '*.db' 2>/dev/null | wc -l)"
echo "  brain/ entries:           $(find "${SRC_CLI}/brain" -mindepth 1 -maxdepth 1 2>/dev/null | wc -l)"
echo "  annotations/ files:       $(find "${SRC_CLI}/annotations" -maxdepth 1 -type f 2>/dev/null | wc -l)"

if [ "$APPLY" -eq 0 ]; then
  echo "Dry-run complete. Re-run with --apply to migrate into $TARGET_HOME and flip profile.json."
  exit 0
fi

if [ -e "${TARGET_HOME}/.gemini/antigravity-cli/antigravity-oauth-token" ] && [ "$FORCE_OVERWRITE" -eq 0 ]; then
  die "target already contains ${TARGET_HOME}/.gemini/antigravity-cli/antigravity-oauth-token (pass --force-overwrite to replace)"
fi

STAGE="${NATIVE_ROOT}/.home.migrating.$$"
mkdir -p "${STAGE}/.gemini/antigravity-cli"
chmod 0700 "$STAGE" "${STAGE}/.gemini" "${STAGE}/.gemini/antigravity-cli"
cp -a "${SRC_CLI}/." "${STAGE}/.gemini/antigravity-cli/"

chown -R "$OWNER" "$STAGE"
chmod 0700 "$STAGE" "${STAGE}/.gemini" "${STAGE}/.gemini/antigravity-cli"
chmod 0600 "${STAGE}/.gemini/antigravity-cli/antigravity-oauth-token"

echo "Verifying SHA-256 parity across every regular file in .gemini/antigravity-cli ..."
python3 - "$SRC_CLI" "${STAGE}/.gemini/antigravity-cli" <<'PY'
import hashlib, os, sys

src_root, dst_root = sys.argv[1], sys.argv[2]

def walk_files(root):
    result = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames.sort()
        filenames.sort()
        for name in filenames:
            full = os.path.join(dirpath, name)
            if os.path.islink(full):
                result.append((os.path.relpath(full, root), ("symlink", os.readlink(full))))
            elif os.path.isfile(full):
                h = hashlib.sha256()
                with open(full, "rb") as fh:
                    while True:
                        chunk = fh.read(1024 * 1024)
                        if not chunk:
                            break
                        h.update(chunk)
                result.append((os.path.relpath(full, root), ("file", h.hexdigest())))
    return result

src_entries = walk_files(src_root)
dst_entries = walk_files(dst_root)
if src_entries != dst_entries:
    src_map = dict(src_entries)
    dst_map = dict(dst_entries)
    missing = sorted(set(src_map) - set(dst_map))
    extra = sorted(set(dst_map) - set(src_map))
    diff = sorted(k for k in set(src_map) & set(dst_map) if src_map[k] != dst_map[k])
    raise SystemExit(
        f"SHA-256 verification failed: missing={missing[:5]} extra={extra[:5]} diff={diff[:5]}"
    )

file_count = sum(1 for _, (kind, _) in src_entries if kind == "file")
db_count = sum(1 for rel, (kind, _) in src_entries if kind == "file" and rel.startswith("conversations/") and rel.endswith(".db"))
print(f"SHA-256 verified: {file_count} files (including {db_count} conversations/*.db, antigravity-oauth-token, installation_id)")
PY

if [ -e "$TARGET_HOME" ]; then
  BACKUP_HOME="${NATIVE_ROOT}/home.pre-migration.$(date -u +%Y%m%dT%H%M%SZ)"
  mv "$TARGET_HOME" "$BACKUP_HOME"
  echo "Existing target home preserved at: $BACKUP_HOME"
fi
mv "$STAGE" "$TARGET_HOME"
STAGE=""

if [ ! -e "$PROFILE_BACKUP" ]; then
  cp -a "$PROFILE_JSON" "$PROFILE_BACKUP"
  chown "$OWNER" "$PROFILE_BACKUP"
  chmod 0600 "$PROFILE_BACKUP"
fi

TMP_PROFILE="${GENS_DIR}/${GENERATION}/.profile.json.migrating.$$"
python3 - "$PROFILE_JSON" "$TMP_PROFILE" <<'PY'
import json, sys
with open(sys.argv[1], "r", encoding="utf-8") as fh:
    data = json.load(fh)
data["account_sandbox"] = False
with open(sys.argv[2], "w", encoding="utf-8") as fh:
    json.dump(data, fh, indent=2)
    fh.write("\n")
PY
import_legacy_disposition "$GENERATION"
chown "$OWNER" "$TMP_PROFILE"
chmod 0600 "$TMP_PROFILE"
mv -f "$TMP_PROFILE" "$PROFILE_JSON"

echo "Migration complete!"
echo "  Migrated home:  $TARGET_HOME"
echo "  Updated profile: $PROFILE_JSON (account_sandbox=false)"
echo "  Profile backup: $PROFILE_BACKUP"
echo "  Untouched image: $HOME_IMG"
echo "Rollback command (if ever needed):"
echo "  mv -f '$PROFILE_BACKUP' '$PROFILE_JSON'  # then reinstall antigravity 0.2.43"
