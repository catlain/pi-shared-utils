/**
 * createJudge 判定骨架测试 — 模型三层回退 / 失败语义
 * （ctx 生命周期与日志格式见 judge-core.test.ts）
 *
 * 模型解析链（三层合并语义）：显式 → 顶层 judgeModel（getSettingsValue，全局）
 * → legacySectionKeys（getEffectiveConfig 三层合并，支持项目级）→ undefined。
 * 失败语义归消费方：统一 null。
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("../llm.js", () => ({ createLLMCaller: vi.fn() }));
vi.mock("../settings.js", () => ({ getSettingsValue: vi.fn().mockReturnValue("") }));
vi.mock("../index.js", () => ({
	getEffectiveConfig: vi.fn().mockReturnValue({ config: { judgeModel: "" }, sources: {} as never }),
}));

import { createLLMCaller } from "../llm.js";
import { getSettingsValue } from "../settings.js";
import { getEffectiveConfig } from "../index.js";
import { createJudge } from "../judge.js";

const mockCreateLLMCaller = vi.mocked(createLLMCaller);
const mockGetSettingsValue = vi.mocked(getSettingsValue);
const mockGetEffectiveConfig = vi.mocked(getEffectiveConfig);

function makeCtx() {
	return {
		model: { id: "default", provider: "session" },
		modelRegistry: { find: vi.fn(), getApiKeyAndHeaders: vi.fn() },
	} as never;
}

/** 可控 mock caller：捕获 (system, user, signal) 并按脚本返回 */
function mockCallerScript(returns: Array<string | Error>) {
	const calls: Array<{ system: string; user: string; signal?: AbortSignal }> = [];
	let i = 0;
	mockCreateLLMCaller.mockImplementation((() => {
		return async (system: string, user: string, signal?: AbortSignal) => {
			calls.push({ system, user, signal });
			const r = returns[Math.min(i++, returns.length - 1)];
			if (r instanceof Error) throw r;
			return r;
		};
	}) as never);
	return calls;
}

/** 永不 resolve 的 caller（直到 abort）——超时路径专用 */
function mockNeverResolveCaller() {
	mockCreateLLMCaller.mockImplementation((() => {
		return async (_s: string, _u: string, signal?: AbortSignal) => {
			return new Promise((_resolve, reject) => {
				signal?.addEventListener("abort", () =>
					reject(new Error("This operation was aborted")),
				);
			});
		};
	}) as never);
}

let logDir: string;
let logPath: string;

beforeEach(() => {
	mockCreateLLMCaller.mockReset();
	mockCreateLLMCaller.mockClear();
	mockGetSettingsValue.mockReturnValue("");
	mockGetEffectiveConfig.mockReturnValue({ config: { judgeModel: "" }, sources: {} as never });
	// mockClear 清调用记录（保留 implementation）——防跨用例泄漏使 not.toHaveBeenCalled 误挂
	mockGetSettingsValue.mockClear();
	mockGetEffectiveConfig.mockClear();
	logDir = mkdtempSync(join(tmpdir(), "judge-test-"));
	logPath = join(logDir, "judge.log");
});

afterEach(() => {
	rmSync(logDir, { recursive: true, force: true });
});

function readLog(): string[] {
	try {
		return readFileSync(logPath, "utf-8").trim().split("\n").filter(Boolean);
	} catch {
		return [];
	}
}

function makeJudge(overrides?: Partial<Parameters<typeof createJudge<string>>[0]>) {
	return createJudge({
		label: "[test-judge]",
		parse: (raw: string) => (raw.includes("是") ? "是" : null),
		judgeLogPath: logPath,
		legacySectionKeys: ["shepherd"],
		...overrides,
	});
}

const INPUT = {
	question: "用户是否在描述 git 异常？",
	text: "commit 之后好像没反应",
	contextLabel: "rule-git",
};

describe("模型三层回退", () => {
	it("显式 model 最高优先", async () => {
		mockGetSettingsValue.mockReturnValue("top/model");
		const calls = mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		await j.judge({ ...INPUT, model: "explicit/model" });
		expect(mockCreateLLMCaller.mock.calls[0][1]).toBe("explicit/model");
		expect(calls).toHaveLength(1);
	});

	it("顶层 judgeModel 次之", async () => {
		mockGetSettingsValue.mockReturnValue("top/model");
		mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		await j.judge(INPUT);
		expect(mockCreateLLMCaller.mock.calls[0][1]).toBe("top/model");
		expect(mockGetEffectiveConfig).not.toHaveBeenCalled();
	});

	it("legacySectionKeys 回退（走 getEffectiveConfig 三层合并）", async () => {
		mockGetEffectiveConfig.mockReturnValue({ config: { judgeModel: "legacy/model" }, sources: {} as never });
		mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		await j.judge(INPUT);
		expect(mockGetEffectiveConfig).toHaveBeenCalledWith(
			"shepherd",
			{ judgeModel: "" },
			process.cwd(),
		);
		expect(mockCreateLLMCaller.mock.calls[0][1]).toBe("legacy/model");
	});

	it("全部未配置时传 undefined（会话默认由 createLLMCaller 处理）", async () => {
		mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		await j.judge(INPUT);
		expect(mockCreateLLMCaller.mock.calls[0][1]).toBeUndefined();
	});

	it("resolved model 写进日志 model 字段", async () => {
		mockGetSettingsValue.mockReturnValue("top/model");
		mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		await j.judge(INPUT);
		expect(readLog()[0]).toMatch(/model=top\/model /);
	});
});

describe("失败语义（统一返回 null，策略归消费方）", () => {
	it("parse 返回 null → [PARSE_FAIL] → null", async () => {
		mockCallerScript(["无法判断"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		expect(await j.judge(INPUT)).toBeNull();
		expect(readLog()[0]).toMatch(
			/^\[PARSE_FAIL\] ts=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z 「rule-git」 temp=0\.1 model=ctx:session\/default raw="无法判断" input="commit 之后好像没反应"$/,
		);
	});

	it("caller 抛错 → [CALL_FAIL] → null", async () => {
		mockCallerScript([new Error("network down")]);
		const j = makeJudge();
		j.setContext(makeCtx());
		expect(await j.judge(INPUT)).toBeNull();
		expect(readLog()[0]).toMatch(
			/^\[CALL_FAIL\] ts=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z 「rule-git」 temp=0\.1 model=ctx:session\/default err="network down" input="commit 之后好像没反应"$/,
		);
	});

	it("超时 abort → [CALL_FAIL] → null", async () => {
		mockNeverResolveCaller();
		const j = makeJudge({ defaultTimeoutMs: 30 });
		j.setContext(makeCtx());
		expect(await j.judge(INPUT)).toBeNull();
		expect(readLog()[0]).toMatch(/^\[CALL_FAIL\] ts=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z 「rule-git」 temp=0\.1 model=ctx:session\/default err="This operation was aborted" input="commit 之后好像没反应"$/);
	});

	it("timeoutMs 输入覆盖 defaultTimeoutMs", async () => {
		mockNeverResolveCaller();
		const j = makeJudge({ defaultTimeoutMs: 10000 });
		j.setContext(makeCtx());
		const t0 = Date.now();
		expect(await j.judge({ ...INPUT, timeoutMs: 30 })).toBeNull();
		expect(Date.now() - t0).toBeLessThan(2000);
	});
});
