import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import { Orchestrator } from "../../src/core/orchestrator.js";
import { PlaywrightAdapter } from "../../src/adapters/browser/playwright-adapter.js";
import { runTaskCommand } from "../../src/cli/commands/run-task.js";

describe("Orchestrator Integration Run", () => {
  let sandbox: string;
  const originalEnv = { ...process.env };

  beforeAll(() => {
    // Keep run artifacts and the marketing-tasks sync out of the repository worktree.
    sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "gaia-operator-run-"));
    process.env.GAIA_OPERATOR_HOME = path.join(sandbox, "home");
    process.env.MARKETING_TASKS_PATH = path.join(sandbox, "marketing-tasks");
    process.env.GAIA_OPERATOR_ALLOW_SIMULATION = "true";
    fs.mkdirSync(process.env.MARKETING_TASKS_PATH, { recursive: true });

    // Mock global.fetch to guarantee reproducible test execution
    global.fetch = vi.fn().mockImplementation((url: string) => {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => {
          if (url.includes("/comments/")) {
            return Promise.resolve([
              { data: { children: [] } },
              {
                data: {
                  children: [
                    {
                      kind: "t1",
                      data: {
                        id: "c1",
                        author: "commenter_one",
                        body: "Ensure you use the standard API.",
                        score: 5,
                        created_utc: Date.now() / 1000
                      }
                    }
                  ]
                }
              }
            ]);
          }
          return Promise.resolve({
            data: {
              children: [
                {
                  kind: "t3",
                  data: {
                    id: "thread1",
                    title: "Struggling with browser agents and Playwright blocking",
                    subreddit: "node",
                    selftext: "How do you run Playwright without getting blocked by Reddit?",
                    score: 10,
                    permalink: "/r/node/comments/thread1",
                    author: "user_test",
                    num_comments: 3,
                    created_utc: Date.now() / 1000
                  }
                }
              ]
            }
          });
        }
      } as any);
    });
  });

  afterAll(() => {
    process.env = originalEnv;
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  afterEach(() => {
    process.exitCode = undefined;
  });

  it("should successfully execute task and create artifacts", async () => {
    const taskPath = path.resolve(__dirname, "../fixtures/reddit-task.json");
    const orchestrator = new Orchestrator();

    const result = await orchestrator.runTask(taskPath);

    expect(result.task_id).toBe("test-task-id");
    expect(result.status).toBe("completed");
    expect(result.blocked).toBe(false);
    expect(result.approval_required).toBe(true); // default requirements for L3/L2

    // Check files exist
    expect(result.artifacts.report).toBeDefined();
    expect(result.artifacts.trace).toBeDefined();
    
    if (result.artifacts.report) {
      expect(fs.existsSync(result.artifacts.report)).toBe(true);
      const content = fs.readFileSync(result.artifacts.report, "utf-8");
      expect(content).toContain("Report: Test Task");
      expect(content).toContain("Platforms Inspected");
    }

    if (result.artifacts.trace) {
      expect(fs.existsSync(result.artifacts.trace)).toBe(true);
      const traceData = JSON.parse(fs.readFileSync(result.artifacts.trace, "utf-8"));
      expect(traceData.task_id).toBe("test-task-id");
      expect(traceData.steps.length).toBeGreaterThan(0);
    }
  });

  it("never reports a failed run as successful, in the result or the marketing-tasks sync", async () => {
    // Simulate the real cloud failure: the pinned Playwright browser build is missing.
    const launch = vi
      .spyOn(PlaywrightAdapter.prototype, "init")
      .mockRejectedValue(new Error("browserType.launch: Executable doesn't exist (fixture)"));
    try {
      const taskPath = path.resolve(__dirname, "../fixtures/reddit-task.json");
      const result = await new Orchestrator().runTask(taskPath);

      expect(result.status).toBe("failed");
      expect(result.recommended_next_action).not.toMatch(/completed successfully/i);
      expect(result.recommended_next_action).toMatch(/failed/i);
      expect(result.recommended_next_action).toContain("trace.json");

      const synced = JSON.parse(
        fs.readFileSync(
          path.join(process.env.MARKETING_TASKS_PATH!, "queue", "completed", "test-task-id_result.json"),
          "utf-8"
        )
      );
      expect(synced.status).toBe("failed");
      expect(synced.recommended_next_action).not.toMatch(/completed successfully/i);
    } finally {
      launch.mockRestore();
    }
  });

  it("run-task exits nonzero when the run fails and zero when it completes", async () => {
    const taskPath = path.resolve(__dirname, "../fixtures/reddit-task.json");
    const launch = vi
      .spyOn(PlaywrightAdapter.prototype, "init")
      .mockRejectedValue(new Error("browserType.launch: Executable doesn't exist (fixture)"));
    try {
      await runTaskCommand(taskPath);
      expect(process.exitCode).toBe(1);
    } finally {
      launch.mockRestore();
    }

    process.exitCode = undefined;
    await runTaskCommand(taskPath);
    expect(process.exitCode).toBeUndefined();
  });
});
