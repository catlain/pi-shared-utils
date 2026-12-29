import { describe, expect, it } from "vitest";

import { isLockTimeoutError } from "../file-lock";

// helper 纯逻辑判定，无需 mock fs。
// 三类规定用例（design D2 / tasks 1.3）：新版带 name 命中 / 旧版仅 message 兑底命中 / 普通 Error 不命中；
// 非 Error 输入为判定语义（instanceof 通道）的边界补全。
describe("isLockTimeoutError", () => {
	it("matches new-version errors carrying structured name", () => {
		const err = Object.assign(new Error("任意文案不影响判定"), { name: "FileLockTimeoutError" });
		expect(isLockTimeoutError(err)).toBe(true);
	});

	it("matches legacy errors via message fallback", () => {
		// 旧版副本：无 name，仅有既有文案 → 兑底通道命中
		const err = new Error("无法获取文件锁: /x/y.lock（尝试 50 次后超时）");
		expect(isLockTimeoutError(err)).toBe(true);
	});

	it("rejects ordinary errors", () => {
		expect(isLockTimeoutError(new Error("普通业务错误"))).toBe(false);
	});

	it("rejects non-Error inputs", () => {
		expect(isLockTimeoutError("无法获取文件锁")).toBe(false);
		expect(isLockTimeoutError(null)).toBe(false);
		expect(isLockTimeoutError(undefined)).toBe(false);
	});
});
