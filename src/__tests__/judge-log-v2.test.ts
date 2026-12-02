/**
 * 判定日志可观测性字段测试（ADR-0079 契约 v2 + judge-log-v21 修订 v2.1）
 *
 * 从 judge-core.test.ts 拆出（文件行数阈值）：四类行 ts=/sid= 时间戳与会话归因、
 * 调用行 temp=/model= 三态、fb= 回退标注、[PARSE_FAIL] raw= 码点截断与转义 v3。
 * 行类型/文件路径不变量的核心断言仍在 judge-core.test.ts。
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

/** 可控 mock caller：v2 用例只关心输出文本；传 Error 则 caller 抛错（[CALL_FAIL] 用例） */
function mockCallerScript(returns: Array<string | Error>) {
	mockCreateLLMCaller.mockImplementation(
		(() => async () => {
			const r = returns[0];
			if (r instanceof Error) throw r;
			return r;
		}) as never,
	);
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

/** v2 用例样板：mock 输出 → makeJudge + setContext → judge，返回日志行（ctxOverride 可注入含 sessionManager 的 ctx） */
async function runLog(
	callerOut: string | Error,
	overrides?: Partial<Parameters<typeof createJudge<string>>[0]>,
	model?: string,
	ctxOverride?: unknown,
) {
	mockCallerScript([callerOut]);
	const j = makeJudge(overrides);
	j.setContext((ctxOverride ?? makeCtx()) as never);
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
		j.setContext({} as unknown as never);
		await j.judge(INPUT);
		expect(readLog()[0]).toMatch(/ model=ctx:无 /);
	});

	it("[PARSE_FAIL] raw= 换行转义 \\n→\\\\n（一行一记录不变量）", async () => {
		const log = await runLog("第一行\n第二行");
		expect(log).toHaveLength(1); // 真实换行漏出会裂成两行
		expect(log[0]).toContain('raw="第一行\\n第二行"');
	});

	it("[PARSE_FAIL] raw= 反斜杠先于引号转义：值含 \\\" 时编码无歧义（smell 门 B-1）", async () => {
		const log = await runLog('a\\"b'); // 原始值 a\"b（字面反斜杠 + 双引号）
		// 编码 a\\\\\"b：标准配对解析还原为 a\"b；若反斜杠未先转义会得到 a\\"b" → 解析成 a\ + 尾垃圾
		expect(log[0]).toContain('raw="a\\\\\\"b"');
	});

	it("[CALL_FAIL] err= 裸反斜杠转义为 \\\\（与 raw= 共用 escapeLogValue）", async () => {
		const log = await runLog(new Error("boom \\ end"));
		expect(log[0]).toContain('err="boom \\\\ end"');
	});

	it("[PARSE_FAIL] raw= 超 200 字截断带 …(+N字) 标记", async () => {
		const m = (await runLog("a".repeat(250) + "\n尾"))[0].match(/raw="([^"]*)" input=/);
		// v2.1 码点计量（design D4）：原始 250a + \n + 尾 = 252 码点 → 截前 200 个 a + …(+52字)（N = 原始剩余码点数，转义引入的 \\n 不占配额）
		expect(m?.[1]).toBe("a".repeat(200) + "…(+52字)");
	});

	it("[PARSE_FAIL] raw= 码点截断代理对不截半：emoji 串 250 码点 → 恰 200 码点且尾部完整（design D4）", async () => {
		const out = "a".repeat(199) + "😀".repeat(51); // 250 码点（😀 为单码点代理对字符）
		const m = (await runLog(out))[0].match(/raw="([^"]*)" input=/);
		expect(m?.[1]).toBe("a".repeat(199) + "😀" + "…(+50字)");
		const body = m?.[1].replace(/…\(\+50字\)$/, "") ?? "";
		expect([...body].length).toBe(200); // 截断片段恰 200 码点
		expect(body.endsWith("😀")).toBe(true); // 第 200 码点是完整 emoji，无孤立半字符
	});

	it("[PARSE_FAIL] 空回复 raw=\"\" 钉住（供应商限流空体形态；排障时区别于「非空但不可解析」）", async () => {
		const log = await runLog("");
		expect(log).toHaveLength(1);
		expect(log[0]).toMatch(/^\[PARSE_FAIL\] ts=\S+ 「rule-git」 temp=0\.1 model=ctx:session\/default raw="" input="commit 之后好像没反应"$/);
	});

	// ---- judge-log-v21 修订（ADR-0079 修订：design D1-D5）----

	it("sid= 注入含 getSessionId 的 ctx：[OK]/[PARSE_FAIL]/[CALL_FAIL] 行均含完整 sid=（design D1，不截断）", async () => {
		const sidCtx = {
			...(makeCtx() as object),
			sessionManager: { getSessionId: () => "01a2b3c4d5e6-full-session-id" },
		};
		const ok = await runLog("是", undefined, undefined, sidCtx);
		expect(ok[0]).toMatch(/ts=\S+ sid=01a2b3c4d5e6-full-session-id 「rule-git」/);
		const pf = await runLog("无法判断", undefined, undefined, sidCtx);
		expect(pf[0]).toMatch(/ts=\S+ sid=01a2b3c4d5e6-full-session-id 「rule-git」/);
		const cf = await runLog(new Error("boom"), undefined, undefined, sidCtx);
		expect(cf[0]).toMatch(/ts=\S+ sid=01a2b3c4d5e6-full-session-id 「rule-git」/);
	});

	it("sid= ctx 无 sessionManager：行无 sid= 字段（ts= 后直接「label」）", async () => {
		const log = await runLog("是");
		expect(log[0]).not.toContain("sid=");
		expect(log[0]).toMatch(/ts=\S+ 「rule-git」/);
	});

	it("sid= 完全未注入：[NO_CTX] 行无 sid= 字段（无会话可归因）", async () => {
		const j = makeJudge();
		await j.judge(INPUT);
		const log = readLog();
		expect(log).toHaveLength(1);
		expect(log[0]).toMatch(/^\[NO_CTX\] /);
		expect(log[0]).not.toContain("sid=");
	});

	it("失败行 model= 对齐：[CALL_FAIL] 显式 id 原样（design D2 三态之一）", async () => {
		const log = await runLog(new Error("boom"), undefined, "explicit/model");
		expect(log[0]).toMatch(/^\[CALL_FAIL\] ts=\S+ 「rule-git」 temp=0\.1 model=explicit\/model err="boom" input=/);
	});

	it("失败行 model= 对齐：[CALL_FAIL] 回退态 ctx:<provider>/<id>", async () => {
		const log = await runLog(new Error("boom"));
		expect(log[0]).toMatch(/ temp=0\.1 model=ctx:session\/default err="boom" /);
	});

	it("失败行 model= 对齐：[CALL_FAIL] 缺失态 ctx:无", async () => {
		mockCallerScript([new Error("boom")]);
		const j = makeJudge();
		j.setContext({} as unknown as never);
		await j.judge(INPUT);
		const log = readLog();
		expect(log[0]).toMatch(/ temp=0\.1 model=ctx:无 err="boom" /);
	});

	it("fb= 回退场景：model= 后追加 fb=\"<requested-id>\"，成功仍 [OK] 且判定结果不受影响（design D3）", async () => {
		mockCreateLLMCaller.mockImplementation(
			((_ctx: unknown, _model: unknown, options?: { onModelFallback?: (requested: string, used: never) => void }) =>
				async () => {
					options?.onModelFallback?.("explicit/gone", { id: "fallback-model" } as never);
					return "是";
				}) as never,
		);
		const j = makeJudge();
		j.setContext(makeCtx());
		const result = await j.judge({ ...INPUT, model: "explicit/gone" });
		expect(result).toBe("是");
		const log = readLog();
		expect(log[0]).toMatch(/^\[OK\] /);
		expect(log[0]).toContain('model=explicit/gone fb="explicit/gone" answer=');
	});

	it("fb= 正常路径：无 registry-miss 则无 fb=（回调零调用）", async () => {
		const log = await runLog("是", undefined, "explicit/model");
		expect(log[0]).not.toContain("fb=");
	});

	it("值域转义 v3：raw= 双引号转义 + 制表符/DEL/裸控制字符折叠空格（design D5）", async () => {
		const log = await runLog('he said "hi"\tTab\u007FDel\u0001Soh\nNext');
		expect(log).toHaveLength(1);
		expect(log[0]).toContain('raw="he said \\"hi\\" Tab Del Soh\\nNext"');
	});

	it("值域转义 v3：err= 双引号转义 + 控制字符折叠（design D5）", async () => {
		const log = await runLog(new Error('bad "quote"\u0007bell'));
		expect(log[0]).toContain('err="bad \\"quote\\" bell"');
	});

	it("值域转义 v3：input= 双引号转义（design D5）", async () => {
		mockCallerScript(["是"]);
		const j = makeJudge();
		j.setContext(makeCtx());
		await j.judge({ ...INPUT, text: 'say "hi" ok' });
		expect(readLog()[0]).toContain('input="say \\"hi\\" ok"');
	});
});
