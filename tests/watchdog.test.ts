/**
 * The hang watchdog (deploy/finlynq-watchdog.sh) restarts a service whose event
 * loop is blocked. It runs as root with nobody watching, so what matters most
 * is when it must NOT restart. The real script runs here against fake
 * systemctl / curl / ps / ss commands; nothing touches a real service.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SCRIPT = path.resolve(__dirname, "../deploy/finlynq-watchdog.sh").replace(/\\/g, "/");
// On Windows a bare `bash` can be WSL, which can't see these paths.
const BASH = process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";
const canRun = process.platform !== "win32" || existsSync(BASH);

const FAKE_SYSTEMCTL = `#!/usr/bin/env bash
case "$1" in
  show) cat "prop.$4" ;;
  restart) echo "restart $3" >> calls; [ -f ignores-sigterm ] || echo 222 > prop.MainPID ;;
  kill) echo "kill $2 $3 $4" >> calls; echo 222 > prop.MainPID ;;
esac
`;

// Git Bash on Windows takes about a second per run, hence the timeout.
describe.skipIf(!canRun)("finlynq-watchdog.sh", { timeout: 30_000 }, () => {
  let dir: string;
  const put = (name: string, text: string) => writeFileSync(path.join(dir, name), text);
  const calls = () =>
    existsSync(path.join(dir, "calls")) ? readFileSync(path.join(dir, "calls"), "utf8").trim().split("\n") : [];
  const secondsAgo = (s: number) => new Date(Date.now() - s * 1000).toISOString();

  /** Two failed checks already counted: the next silent one restarts. */
  function twoFailuresSoFar() {
    mkdirSync(path.join(dir, "state"), { recursive: true });
    put("state/pf-test.failures", "111 2\n");
  }

  /** One timer tick. */
  function tick(service = "pf-test") {
    const r = spawnSync(
      BASH,
      ["-c", 'cd "$1" && PATH="$PWD/bin:$PATH" WATCHDOG_STATE_DIR="$PWD/state" WATCHDOG_STOP_WAIT=1 bash "$2" "$3"', "_", dir.replace(/\\/g, "/"), SCRIPT, service],
      { encoding: "utf8" },
    );
    return { code: r.status, out: r.stdout + r.stderr };
  }

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "watchdog-"));
    mkdirSync(path.join(dir, "bin"));
    const bins: Record<string, string> = {
      systemctl: FAKE_SYSTEMCTL,
      curl: '#!/usr/bin/env bash\necho "$@" > curl-args\ncat http-status\n',
      ps: "#!/usr/bin/env bash\n",
      ss: "#!/usr/bin/env bash\n",
    };
    for (const [name, body] of Object.entries(bins)) {
      put(`bin/${name}`, body);
      chmodSync(path.join(dir, "bin", name), 0o755);
    }
    put("prop.ActiveState", "active\n");
    put("prop.MainPID", "111\n");
    put("prop.ExecMainStartTimestamp", secondsAgo(3600));
    put("prop.Environment", "NODE_ENV=production PORT=3999 HOSTNAME=127.0.0.1\n");
    put("http-status", "000");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("restarts after three checks in a row with no answer, not before", () => {
    tick();
    tick();
    expect(calls()).toEqual([]);
    expect(tick().out).toContain("RESTARTING pf-test");
    expect(calls()).toEqual(["restart pf-test"]);
    expect(readFileSync(path.join(dir, "curl-args"), "utf8")).toContain("http://127.0.0.1:3999/api/healthz");
  });

  it("kills a process that ignores SIGTERM", () => {
    put("ignores-sigterm", "");
    twoFailuresSoFar();
    tick();
    expect(calls()).toEqual(["restart pf-test", "kill --kill-whom=main --signal=SIGKILL pf-test"]);
  });

  it("starts counting again after any answer", () => {
    twoFailuresSoFar();
    put("http-status", "200");
    expect(tick().out).toContain("answering again");
    put("http-status", "000");
    tick();
    tick();
    expect(calls()).toEqual([]);
  });

  it("does not restart when the app answers 503 (a restart would not fix the database)", () => {
    put("http-status", "503");
    twoFailuresSoFar();
    expect(tick().out).toContain("not a hang");
    expect(calls()).toEqual([]);
  });

  it("does not carry failures over to a new process", () => {
    twoFailuresSoFar();
    put("prop.MainPID", "112\n");
    tick();
    expect(calls()).toEqual([]);
  });

  it.each(["inactive", "deactivating", "activating", "failed"])("leaves a service that is %s alone", (state) => {
    put("prop.ActiveState", `${state}\n`);
    twoFailuresSoFar();
    tick();
    expect(calls()).toEqual([]);
  });

  it("leaves a freshly started service alone", () => {
    put("prop.ExecMainStartTimestamp", secondsAgo(30));
    twoFailuresSoFar();
    tick();
    expect(calls()).toEqual([]);
  });

  it("gives up after three restarts in an hour, and resumes once they are old", () => {
    const now = Math.floor(Date.now() / 1000);
    twoFailuresSoFar();
    put("state/pf-test.restarts", [now - 1800, now - 1200, now - 600].join("\n") + "\n");
    const gaveUp = tick();
    expect(gaveUp.code).toBe(1);
    expect(gaveUp.out).toContain("needs a person");
    expect(calls()).toEqual([]);

    put("state/pf-test.restarts", [now - 9000, now - 1200, now - 600].join("\n") + "\n");
    tick();
    expect(calls()).toEqual(["restart pf-test"]);
  });

  it("refuses a missing or malformed service name, and a service with no PORT", () => {
    expect(tick("").code).toBe(2);
    expect(tick("pf;reboot").code).toBe(2);
    put("prop.Environment", "NODE_ENV=production\n");
    expect(tick().code).toBe(2);
    expect(calls()).toEqual([]);
  });
});
