/**
 * createJudge 判定骨架测试 — 核心：ctx 生命周期 / 输入拼装 / 成功路径日志
 * （模型回退与失败语义见 judge-model-fail.test.ts；日志 v2 字段逐字段断言
 * 见 judge-log-v2.test.ts）
 *
 * 日志格式 v2.1 契约断言（ADR-0079 + judge-log-v21 修订 design D1–D5；行类型/
 * 文件路径不变承 ADR-0039，行内字段序演进）：四类行 ts= 发起时刻 → sid= 会话
 * 归因（无会话省略）→ 「label」；调用行 temp=（默认 0.1；NO_CTX 无）→ model=
 * 三态 = 显式/配置 id 原样 / 回退 ctx:<provider>/<id>（缺失 ctx:无）→ (fb= 仅
 * registry-miss 回退时) → 既有其余字段；值域转义 v3 与 raw= 码点截断见
 * judge-log-v2.test.ts。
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

let logDir: string;
let logPath: string;

beforeEach(() => {
	mockCreateLLMCaller.mockReset();
	mockCreateLLMCaller.mockClear();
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

describe("ctx 生命周期", () => {
	it("未注入 ctx 时返回 null 并记 [NO_CTX]", async () => {
		const j = makeJudge();
		const out = await j.judge(INPUT);
		expect(out).toBeNull();
		expect(mockCreateLLMCaller).not.toHaveBeenCalled();
		const log = readLog();
		expect(log).toHaveLength(1);
		expect(log[0]).toMatch(
			/^\[NO_CTX\] ts=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z 「rule-git」 未注入 ExtensionContext input="commit 之后好像没反应"$/,
		);
		expect(log[0]).not.toMatch(/temp=/); // NO_CTX 未发生调用，仅时间戳（ADR-0079）
	});

	it("setContext 后正常判定，resetContext 后回到 NO_CTX", async () => {
		const calls = mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		expect(await j.judge(INPUT)).toBe("是");
		expect(calls).toHaveLength(1);
		j.resetContext();
		expect(await j.judge(INPUT)).toBeNull();
		expect(calls).toHaveLength(1);
	});
});

describe("输入拼装", () => {
	it("包裹格式：question + 分隔符 + 待判断文本", async () => {
		const calls = mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		await j.judge(INPUT);
		const user = calls[0].user;
		expect(user).toContain("用户是否在描述 git 异常？");
		expect(user).toContain("<<<BEGIN_TEXT>>>\ncommit 之后好像没反应\n<<<END_TEXT>>>");
		expect(user.indexOf("<<<BEGIN_TEXT>>>")).toBeGreaterThan(
			user.indexOf("用户是否在描述 git 异常？"),
		);
	});

	it("systemPrompt 缺省用 JUDGE_BASE_SYSTEM_PROMPT，可整体覆盖", async () => {
		const calls = mockCallerScript(["是"]);
		const j1 = makeJudge();
		j1.setContext(makeCtx());
		await j1.judge(INPUT);
		expect(calls[0].system).toContain("你是判断器");

		const calls2 = mockCallerScript(["是"]);
		const j2 = makeJudge({ systemPrompt: "自定义系统提示" });
		j2.setContext(makeCtx());
		await j2.judge(INPUT);
		expect(calls2[0].system).toBe("自定义系统提示");
	});

	it("超长文本截断到 8000 字符", async () => {
		const calls = mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		await j.judge({ ...INPUT, text: "x".repeat(10000) });
		const m = calls[0].user.match(/<<<BEGIN_TEXT>>>\n(x*)\n<<<END_TEXT>>>/);
		expect(m?.[1].length).toBe(8000);
	});
});

describe("成功路径与日志格式", () => {
	it("[OK] 行逐字段：ts/contextLabel/answer/temp/model(会话回退=ctx:provider/id)/耗时ms/input", async () => {
		mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		expect(await j.judge(INPUT)).toBe("是");
		const log = readLog();
		expect(log).toHaveLength(1);
		expect(log[0]).toMatch(
			/^\[OK\] ts=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z 「rule-git」 temp=0\.1 model=ctx:session\/default answer=是 \d+ms input="commit 之后好像没反应"$/,
		);
	});

	it("input 预览：空白折叠 + 80 字符截断", async () => {
		mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		await j.judge({ ...INPUT, text: "a  \n b\t\tc ".repeat(30) });
		const m = readLog()[0].match(/input="([^"]*)"$/);
		expect(m?.[1].length).toBeLessThanOrEqual(80);
		expect(m?.[1]).not.toMatch(/\s\s/);
	});
});

describe("判定温度", () => {
	it("默认透传 temperature 0.1（判定任务低温度稳定输出）", async () => {
		mockCallerScript(["是"]);
		const ctx = makeCtx();
		const j = makeJudge();
		j.setContext(ctx);
		await j.judge(INPUT);
		expect(mockCreateLLMCaller).toHaveBeenCalledWith(ctx, undefined, {
			label: "[test-judge]",
			temperature: 0.1,
			onModelFallback: expect.any(Function),
		});
	});

		it("judgeTemperature 自定义值透传", async () => {
			mockCallerScript(["是"]);
			const ctx = makeCtx();
			const j = makeJudge({ judgeTemperature: 0.3 });
			j.setContext(ctx);
			await j.judge(INPUT);
			expect(mockCreateLLMCaller).toHaveBeenCalledWith(ctx, undefined, {
				label: "[test-judge]",
				temperature: 0.3,
				onModelFallback: expect.any(Function),
			});
		});
	});
