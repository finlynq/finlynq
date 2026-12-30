/**
 * The nightly backup (deploy/finlynq-backup.sh) runs with nobody watching, so
 * what matters most is that a bad run never looks like a good one and never
 * deletes older backups. The real script runs here against fake systemctl /
 * pg_dump / gpg / df commands; the fake gpg "encrypts" by reversing each line.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SCRIPT = path.resolve(__dirname, "../deploy/finlynq-backup.sh").replace(/\\/g, "/");
// On Windows a bare `bash` can be WSL, which can't see these paths.
const BASH = process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";
const canRun = process.platform !== "win32" || existsSync(BASH);

const COMPLETE = "CREATE TABLE t();\n--\n-- PostgreSQL database dump complete\n--\n";

const FAKE_GPG = `#!/usr/bin/env bash
[ -f gpg-fails ] && exit 2
mode=; out=; last=
while [ $# -gt 0 ]; do
  case "$1" in
    --symmetric) mode=enc ;;
    --decrypt) mode=dec ;;
    --output) out="$2"; shift ;;
  esac
  last="$1"; shift
done
if [ "$mode" = enc ]; then rev > "$out"; else rev < "$last"; fi
`;

// Git Bash on Windows takes about a second per run, hence the timeout.
describe.skipIf(!canRun)("finlynq-backup.sh", { timeout: 30_000 }, () => {
  let dir: string;
  const put = (name: string, text: string) => writeFileSync(path.join(dir, name), text);
  const backups = () => readdirSync(path.join(dir, "backups")).sort();
  const pgDumpArgs = () => readFileSync(path.join(dir, "pg_dump-args"), "utf8").trim();

  /** An existing backup, `days` old. */
  function oldBackup(name: string, days: number) {
    put(`backups/${name}`, "old");
    const when = new Date(Date.now() - days * 86_400_000);
    utimesSync(path.join(dir, "backups", name), when, when);
  }

  function run(service = "pf-test", env = "") {
    const r = spawnSync(
      BASH,
      ["-c", `cd "$1" && ${env} PATH="$PWD/bin:$PATH" BACKUP_DIR="$PWD/backups" BACKUP_ENCRYPTION_KEY_FILE="$PWD/key" bash "$2" "$3"`, "_", dir.replace(/\\/g, "/"), SCRIPT, service],
      { encoding: "utf8" },
    );
    return { code: r.status, out: r.stdout + r.stderr };
  }

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "backup-"));
    mkdirSync(path.join(dir, "bin"));
    mkdirSync(path.join(dir, "backups"));
    const bins: Record<string, string> = {
      systemctl: '#!/usr/bin/env bash\ncat "prop.$4"\n',
      pg_dump: '#!/usr/bin/env bash\necho "$@" > pg_dump-args\ncat dump\n[ ! -f pg_dump-fails ]\n',
      gpg: FAKE_GPG,
      rev: "#!/usr/bin/env bash\nwhile IFS= read -r l; do o=; for ((i=${#l}-1;i>=0;i--)); do o+=${l:i:1}; done; printf '%s\\n' \"$o\"; done\n",
      df: '#!/usr/bin/env bash\necho header\necho "/dev/x 40000 1 $(cat free-mb) 50% /"\n',
    };
    for (const [name, body] of Object.entries(bins)) {
      put(`bin/${name}`, body);
      chmodSync(path.join(dir, "bin", name), 0o755);
    }
    put("key", "secret\n");
    put("free-mb", "15000");
    put("dump", COMPLETE);
    put("app.env", "OTHER=1\nDATABASE_URL=postgres://wrong\nPF_DATABASE_URL=\"postgres://right\"\r\n");
    put("prop.EnvironmentFiles", "app.env (ignore_errors=no)\n");
    put("prop.Environment", "NODE_ENV=production PORT=3999\n");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("writes one encrypted, checked backup of the app's own database", () => {
    const r = run();
    expect(r.out).toContain("Backup complete and checked");
    expect(r.code).toBe(0);
    expect(backups()).toEqual([expect.stringMatching(/^pf-test_\d{8}_\d{6}\.sql\.gpg$/)]);
    expect(readFileSync(path.join(dir, "backups", backups()[0]), "utf8")).not.toContain("dump complete");
    expect(pgDumpArgs()).toBe("postgres://right");
  });

  it("reads the URL from the unit when there is no env file", () => {
    put("prop.EnvironmentFiles", "\n");
    put("prop.Environment", "PORT=3999 DATABASE_URL=postgres://inline\n");
    expect(run().code).toBe(0);
    expect(pgDumpArgs()).toBe("postgres://inline");
  });

  it.each([
    ["pg_dump fails part way", () => put("pg_dump-fails", ""), "stopped with an error"],
    ["gpg fails", () => put("gpg-fails", ""), "stopped with an error"],
    ["the dump is cut short", () => put("dump", "CREATE TABLE t();\n"), "complete dump"],
    ["the key is missing", () => rmSync(path.join(dir, "key")), "refusing to write an unencrypted dump"],
    ["the disk is nearly full", () => put("free-mb", "900"), "only 900 MB free"],
    ["the unit has no database URL", () => put("app.env", "OTHER=1\n"), "no database URL"],
  ])("fails, leaves no file and prunes nothing when %s", (_name, breakIt, message) => {
    const old = [1, 2, 3, 4].map((n) => `pf-test_2026010${n}_000000.sql.gpg`);
    old.forEach((name) => oldBackup(name, 30));
    breakIt();
    const r = run();
    expect(r.code).toBe(1);
    expect(r.out).toContain(message);
    expect(backups()).toEqual(old);
  });

  it("prunes only its own old files and always keeps the newest three", () => {
    oldBackup("pf-test_20260101_000000.sql.gpg", 40);
    oldBackup("pf-test_20260102_000000.sql.gpg", 30);
    oldBackup("pf-test_20260103_000000.sql.gpg", 20);
    oldBackup("pf-test-dev_20260101_000000.sql.gpg", 40);
    oldBackup("notes.tgz", 40);
    expect(run().code).toBe(0);
    const left = backups();
    expect(left).not.toContain("pf-test_20260101_000000.sql.gpg");
    expect(left).toContain("pf-test_20260102_000000.sql.gpg");
    expect(left).toContain("pf-test_20260103_000000.sql.gpg");
    expect(left).toContain("pf-test-dev_20260101_000000.sql.gpg");
    expect(left).toContain("notes.tgz");
  });

  it("refuses a service name that is not a plain word", () => {
    expect(run("../pf").code).toBe(2);
    expect(backups()).toEqual([]);
  });
});
