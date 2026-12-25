/**
 * 不变量回归：barrel 加载期不触碰宿主 SDK。
 *
 * 背景：宿主 alias 只配置在 pi 进程内的 jiti 实例上；经裸 jiti 加载 barrel 的
 * 独立进程（pi-feishu 网关：spawn 出的 node 子进程）解析不到 SDK。tokens.ts
 * 曾顶层 import 宿主，令整个 barrel 在加载期崩溃（2026-12，网关起不来的根因）。
 *
 * 本文件把 SDK 钉为「不可解析」：mock 工厂抛错 → tokens.ts 预热 import() reject；
 * vitest 下的同步兜底是原生 require（不经 alias），上游目录链也无 SDK 副本
 * （依赖规范基线）→ 同样不可得。断言：barrel 可加载、估算入口调用时才抛指向
 * SDK 的明确错误。若「调用时抛错」一项变红，先查 walk-up 链上是否混入 SDK 副本
 * （scripts/scan-deps.sh 基线应为 0）。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@earendil-works/pi-coding-agent", () => {
	throw new Error("SIMULATED_UNRESOLVABLE_SDK");
});

/** 宿主 estimateTokens 的消息形参类型（经签名间接取型） */
type HostMessage = Parameters<typeof import("../tokens").estimateTokensForMessage>[0];

describe("宿主 SDK 不可解析（独立进程场景）", () => {
	it("barrel 加载不抛错", async () => {
		await expect(import("../index")).resolves.toBeTypeOf("object");
	});

	it("估算入口加载期可取，调用时才抛指向 SDK 的明确错误", async () => {
		const barrel = await import("../index");
		expect(typeof barrel.estimateTokens).toBe("function");
		expect(typeof barrel.estimateTokensForMessage).toBe("function");

		const view = { role: "user", content: "abcd", timestamp: 0 } as unknown as HostMessage;
		expect(() => barrel.estimateTokens("abcd")).toThrow(/@earendil-works\/pi-coding-agent/);
		expect(() => barrel.estimateTokensForMessage(view)).toThrow(/@earendil-works\/pi-coding-agent/);
	});
});
