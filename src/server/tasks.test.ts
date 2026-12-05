import { describe, test, expect, beforeEach } from "bun:test";
import { db, wrappedDb, ensureDefaultHousehold } from "./db";
import { handle } from "./index";
import { handle as coreHandle } from "../core/handler";

const ORIGIN = "http://127.0.0.1:3000";
const base = "http://localhost";

beforeEach(() => {
  db.run("DELETE FROM tasks");
  db.run("DELETE FROM memberships");
  db.run("DELETE FROM households");
});

describe("dev UI", () => {
  test("GET / serves the Tasks UI", async () => {
    const res = await handle(new Request(`${base}/`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("HouseHolder");
    expect(html).toContain('/app.js');
  });

  test("GET /app.js serves the client script", async () => {
    const res = await handle(new Request(`${base}/app.js`));
    expect(res.status).toBe(200);
    const js = await res.text();
    expect(js).toContain("filterAssignee");
  });

  test("GET /styles.css serves the stylesheet", async () => {
    const res = await handle(new Request(`${base}/styles.css`));
    expect(res.status).toBe(200);
    const css = await res.text();
    expect(css).toContain("--primary");
  });
});

describe("auth gating", () => {
  test("GET /api/me returns 401 when signed out", async () => {
    const res = await handle(new Request(`${base}/api/me`));
    expect(res.status).toBe(401);
  });

  test("GET tasks returns 401 when signed out", async () => {
    const res = await handle(new Request(`${base}/api/households/x/tasks`));
    expect(res.status).toBe(401);
  });

  test("foreign-origin POST returns 403", async () => {
    const res = await handle(
      new Request(`${base}/api/households/x/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://evil.example" },
        body: JSON.stringify({ title: "x" }),
      }),
    );
    expect(res.status).toBe(403);
  });

  test("foreign-origin PATCH returns 403", async () => {
    const res = await handle(
      new Request(`${base}/api/households/x/tasks/1`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: "http://evil.example" },
        body: JSON.stringify({ completed: true }),
      }),
    );
    expect(res.status).toBe(403);
  });
});

describe("per-user data isolation (DB level)", () => {
  test("two users get separate default households and cannot see each other's tasks", () => {
    const h1 = ensureDefaultHousehold("user-a");
    const h2 = ensureDefaultHousehold("user-b");
    expect(h1).not.toBe(h2);

    db.run("INSERT INTO tasks (household_id, title, created_by) VALUES (?, ?, ?)", [h1, "A's task", "user-a"]);
    db.run("INSERT INTO tasks (household_id, title, created_by) VALUES (?, ?, ?)", [h2, "B's task", "user-b"]);

    const aTasks = db.query("SELECT title FROM tasks WHERE household_id = ?").all(h1) as { title: string }[];
    const bTasks = db.query("SELECT title FROM tasks WHERE household_id = ?").all(h2) as { title: string }[];
    expect(aTasks.map((t) => t.title)).toEqual(["A's task"]);
    expect(bTasks.map((t) => t.title)).toEqual(["B's task"]);

    // Membership scoping: user-a is not a member of user-b's household.
    const mem = db
      .query("SELECT role FROM memberships WHERE household_id = ? AND user_id = ? AND active = 1")
      .get(h2, "user-a");
    expect(mem).toBeNull();
  });

  test("ensureDefaultHousehold is idempotent", () => {
    const first = ensureDefaultHousehold("user-c");
    const second = ensureDefaultHousehold("user-c");
    expect(first).toBe(second);
  });
});
describe("XSS safety (UI rendering)", () => {
  test("served HTML contains no innerHTML usage", async () => {
    const res = await handle(new Request(`${base}/`));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain("innerHTML");
  });

  test("served app.js contains no innerHTML usage", async () => {
    const res = await handle(new Request(`${base}/app.js`));
    expect(res.status).toBe(200);
    const js = await res.text();
    expect(js).not.toContain("innerHTML");
  });

  test("served app.js renders user-controlled fields via textContent", async () => {
    const res = await handle(new Request(`${base}/app.js`));
    const js = await res.text();
    expect(js).toContain("title.textContent = t.title");
    expect(js).toContain(".textContent = labelFor(");
  });

  test("crafted XSS payload round-trips verbatim as JSON (client must escape)", async () => {
    const hid = ensureDefaultHousehold("xss-user");
    const payload = '<img src=x onerror=alert(1)>';
    db.run("INSERT INTO tasks (household_id, title, created_by) VALUES (?, ?, ?)", [hid, payload, "xss-user"]);

    const res = await coreHandle(new Request(`${base}/api/households/${hid}/tasks`), {
      db: wrappedDb,
      auth: { getUser: async () => ({ sub: "xss-user", email: "x@y.z" }) },
      origin: base,
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { tasks: { title: string }[] };
    expect(data.tasks).toHaveLength(1);
    expect(data.tasks[0].title).toBe(payload);
  });
});

describe("V3 validation UX (app.js)", () => {
  let appJs = "";
  let styles = "";
  beforeEach(async () => {
    const jsRes = await handle(new Request(`${base}/app.js`));
    appJs = await jsRes.text();
    const cssRes = await handle(new Request(`${base}/styles.css`));
    styles = await cssRes.text();
  });

  test("aria-describedby links error spans to inputs", () => {
    expect(appJs).toContain('input.setAttribute("aria-describedby", err.id)');
    expect(appJs).toContain("aria-describedby");
  });

  test("blur validation covers all validated fields", () => {
    for (const id of ["invName", "invQty", "invUnit", "calTitle", "calStart", "limitAmount"]) {
      expect(appJs).toContain(`${id}.addEventListener(\"blur\"`);
    }
  });

  test("destructive/async actions use withLoading", () => {
    expect(appJs).toContain('withLoading(del, "Removing…"');
    expect(appJs).toContain('withLoading(adv, "Advancing…"');
    expect(appJs).toContain('withLoading(seedLowStockBtn, "Adding…"');
    expect(appJs).toContain('withLoading(notifReadAllBtn, "Marking…"');
  });

  test("mobile section nav has scroll-spy and keyboard nav", () => {
    expect(appJs).toContain("IntersectionObserver");
    expect(appJs).toContain('e.key === "ArrowRight"');
    expect(styles).toContain('aria-current="true"');
  });
});
