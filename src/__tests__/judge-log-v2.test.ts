/**
 * 判定日志 v2 可观测性字段测试（ADR-0079 判定日志可观测性契约 v2）
 *
 * 从 judge-core.test.ts 拆出（文件行数阈值）：四类行 ts= 时间戳、调用行 temp=、
 * model 三态、[PARSE_FAIL] raw= 截断与转义。行类型/文件路径不变量的核心断言
 * 仍在 judge-core.test.ts。
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("../llm.js", () => ({ createLLMCaller: vi.fn() }));
vi.mock("../settings.js", () => ({ getSettingsValue: vi.fn().mockReturnValue("") }));
vi.mock("../index.js", () => ({
	getEffectiveConfig: vi.fn().mockReturnValue({ config: { judgeModel: "" } }),
}));

import { createLLMCaller } from "../llm.js";
import { createJudge } from "../judge.js";

const mockCreateLLMCaller = vi.mocked(createLLMCaller);

function makeCtx() {
	return {
		model: { id: "default", provider: "session" },
		modelRegistry: { find: vi.fn(), getApiKeyAndHeaders: vi.fn() },
	} as never;
}

/** 可控 mock caller：v2 用例只关心输出文本 */
function mockCallerScript(returns: string[]) {
	mockCreateLLMCaller.mockImplementation((() => async () => returns[0]) as never);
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

let logDir: string;
let logPath: string;

beforeEach(() => {
	mockCreateLLMCaller.mockReset();
	mockCreateLLMCaller.mockClear();
	logDir = mkdtempSync(join(tmpdir(), "judge-v2-test-"));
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

/** v2 用例样板：mock 输出 → makeJudge + setContext → judge，返回日志行 */
async function runLog(
	callerOut: string,
	overrides?: Partial<Parameters<typeof createJudge<string>>[0]>,
	model?: string,
) {
	mockCallerScript([callerOut]);
	const j = makeJudge(overrides);
	j.setContext(makeCtx());
	await j.judge(model ? { ...INPUT, model } : INPUT);
	return readLog();
}

describe("日志格式 v2 字段（ADR-0079 判定日志可观测性契约）", () => {
	it("[OK] 行 temp= 记判定实际使用值（override 0.3）", async () => {
		expect((await runLog("是", { judgeTemperature: 0.3 }))[0]).toMatch(/ temp=0\.3 model=/);
	});

	it("[OK] 行 model= 显式 id 原样（model 三态之二）", async () => {
		expect((await runLog("是", undefined, "explicit/model"))[0]).toMatch(/ model=explicit\/model /);
	});

	it("[OK] 行 model= 会话模型缺失时打 ctx:无（model 三态之三）", async () => {
		mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext({} as never);
		await j.judge(INPUT);
		expect(readLog()[0]).toMatch(/ model=ctx:无 /);
	});

	it("[PARSE_FAIL] raw= 换行转义 \\n→\\\\n（一行一记录不变量）", async () => {
		const log = await runLog("第一行\n第二行");
		expect(log).toHaveLength(1); // 真实换行漏出会裂成两行
		expect(log[0]).toContain('raw="第一行\\n第二行"');
	});

	it("[PARSE_FAIL] raw= 超 200 字截断带 …(+N字) 标记", async () => {
		const m = (await runLog("a".repeat(250) + "\n尾"))[0].match(/raw="([^"]*)" input=/);
		// 转义后长度 = 250a + "\\n"(2) + "尾"(1) = 253；截 200 → 前 200 个 a + …(+53字)
		expect(m?.[1]).toBe("a".repeat(200) + "…(+53字)");
	});

	it("[PARSE_FAIL] 空回复 raw=\"\" 钉住（供应商限流空体形态；排障时区别于「非空但不可解析」）", async () => {
		const log = await runLog("");
		expect(log).toHaveLength(1);
		expect(log[0]).toMatch(/^\[PARSE_FAIL\] ts=\S+ 「rule-git」 temp=0\.1 raw="" input="commit 之后好像没反应"$/);
	});
});
