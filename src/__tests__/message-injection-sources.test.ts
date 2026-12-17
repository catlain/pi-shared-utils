import { describe, expect, it } from "vitest";

import { INJECTION_SOURCES, SOURCE_MARKERS } from "../message-injection";

// ---------------------------------------------------------------------------
// 值域表断言（tasks 1.2：值域恰为 human/automation 两值；标记长度逐条 ≤12 含括号；
// 标记词为设计提案，apply 期以回归锁定）
// ---------------------------------------------------------------------------

describe("SOURCE_MARKERS 值域表", () => {
	it("值域恰为 human / automation 两值", () => {
		expect(INJECTION_SOURCES).toHaveLength(2);
		expect([...INJECTION_SOURCES]).toEqual(["human", "automation"]);
	});

	it("每个来源映射唯一短标记，形态 [标记词]、含括号总长 ≤12 字符", () => {
		for (const source of INJECTION_SOURCES) {
			const marker = SOURCE_MARKERS[source];
			expect(marker).toMatch(/^\[.+\]$/);
			expect(marker.length).toBeLessThanOrEqual(12);
		}
		expect(SOURCE_MARKERS.human).toBe("[飞书]");
		expect(SOURCE_MARKERS.automation).toBe("[auto]");
	});

	it("初始映射落地：human→[飞书]、automation→[auto]", () => {
		expect(Object.keys(SOURCE_MARKERS).sort()).toEqual(["automation", "human"]);
	});
});
