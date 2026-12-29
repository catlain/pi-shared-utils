import { beforeEach, describe, expect, it, vi } from "vitest";

// ── Mock fs ─────────────────────────────────────────────
// vi.hoisted ensures variables are available before vi.mock factory runs

const { mockMkdirSync, mockRmdirSync, mockStatSync } = vi.hoisted(() => ({
	mockMkdirSync: vi.fn(),
	mockRmdirSync: vi.fn(),
	mockStatSync: vi.fn(),
}));

vi.mock("node:fs", () => ({
	mkdirSync: mockMkdirSync,
	rmdirSync: mockRmdirSync,
	statSync: mockStatSync,
}));

import { acquireLock, releaseLock, withFileLock } from "../file-lock";

const EEXIST_ERROR = Object.assign(new Error("EEXIST"), { code: "EEXIST" });
const UNKNOWN_ERROR = new Error("unknown");

function makeRecentStat(): { mtimeMs: number } {
	return { mtimeMs: Date.now() };
}

function makeStaleStat(): { mtimeMs: number } {
	return { mtimeMs: 0 };
}

// ── Tests ───────────────────────────────────────────────

beforeEach(() => {
	vi.clearAllMocks();
});

describe("acquireLock", () => {
	it("succeeds on first attempt", () => {
		mockMkdirSync.mockReturnValue(undefined);
		acquireLock("/tmp/test.lock");
		expect(mockMkdirSync).toHaveBeenCalledTimes(1);
		expect(mockMkdirSync).toHaveBeenCalledWith("/tmp/test.lock.lock");
	});

	it("rethrows non-EEXIST error", () => {
		mockMkdirSync.mockImplementation(() => {
			throw UNKNOWN_ERROR;
		});
		expect(() => acquireLock("/tmp/test.lock")).toThrow(UNKNOWN_ERROR);
	});

	it("handles EEXIST with stale lock, removes and retries success", () => {
		mockMkdirSync
			.mockImplementationOnce(() => {
				throw EEXIST_ERROR;
			})
			.mockReturnValue(undefined);
		mockStatSync.mockReturnValue(makeStaleStat());

		acquireLock("/tmp/test.lock");

		expect(mockMkdirSync).toHaveBeenCalledTimes(2);
		expect(mockStatSync).toHaveBeenCalledTimes(1);
		expect(mockStatSync).toHaveBeenCalledWith("/tmp/test.lock.lock");
		expect(mockRmdirSync).toHaveBeenCalledWith("/tmp/test.lock.lock");
	});

	it("handles EEXIST with statSync throw, retries and succeeds", () => {
		mockMkdirSync
			.mockImplementationOnce(() => {
				throw EEXIST_ERROR;
			})
			.mockReturnValue(undefined);
		mockStatSync.mockImplementation(() => {
			throw new Error("ENOENT");
		});

		acquireLock("/tmp/test.lock");

		expect(mockMkdirSync).toHaveBeenCalledTimes(2);
		expect(mockStatSync).toHaveBeenCalledTimes(1);
	});

	it("handles EEXIST with non-stale lock, retries and succeeds after busy-wait", () => {
		mockMkdirSync
			.mockImplementationOnce(() => {
				throw EEXIST_ERROR;
			})
			.mockReturnValue(undefined);
		mockStatSync.mockReturnValue(makeRecentStat());

		acquireLock("/tmp/test.lock");

		expect(mockMkdirSync).toHaveBeenCalledTimes(2);
		expect(mockStatSync).toHaveBeenCalledTimes(1);
	});

	it("times out after MAX_ATTEMPTS with EEXIST each time", () => {
		mockMkdirSync.mockImplementation(() => {
			throw EEXIST_ERROR;
		});
		mockStatSync.mockReturnValue(makeRecentStat());

		expect(() => acquireLock("/tmp/test.lock")).toThrow("无法获取文件锁: /tmp/test.lock.lock（尝试 50 次后超时）");

		expect(mockMkdirSync).toHaveBeenCalledTimes(50);
		expect(mockStatSync).toHaveBeenCalledTimes(50);
		expect(mockRmdirSync).not.toHaveBeenCalled();
	});

	it("timeout error carries structured name FileLockTimeoutError with intact message", () => {
		mockMkdirSync.mockImplementation(() => {
			throw EEXIST_ERROR;
		});
		mockStatSync.mockReturnValue(makeRecentStat());

		let caught: unknown;
		try {
			acquireLock("/tmp/test.lock");
		} catch (err) {
			caught = err;
		}

		expect(caught).toBeInstanceOf(Error);
		expect((caught as Error).name).toBe("FileLockTimeoutError");
		// message 逐字符保持既有整句（与 :104 既有断言同一文案）
		expect((caught as Error).message).toBe("无法获取文件锁: /tmp/test.lock.lock（尝试 50 次后超时）");
	});

	it("keeps retrying when stale lock removal fails (directory busy)", () => {
		// 过时锁删不掉（EBUSY / ENOTEMPTY）→ 不得上抛，视为仍被占用继续重试
		mockMkdirSync
			.mockImplementationOnce(() => {
				throw EEXIST_ERROR;
			})
			.mockReturnValue(undefined);
		mockStatSync.mockReturnValue(makeStaleStat());
		mockRmdirSync.mockImplementationOnce(() => {
			throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
		});

		acquireLock("/tmp/test.lock");

		expect(mockMkdirSync).toHaveBeenCalledTimes(2);
		expect(mockRmdirSync).toHaveBeenCalledTimes(1);
	});
});

describe("releaseLock", () => {
	it("removes lock directory", () => {
		mockRmdirSync.mockReturnValue(undefined);
		releaseLock("/tmp/test.lock");
		expect(mockRmdirSync).toHaveBeenCalledWith("/tmp/test.lock.lock");
	});

	it("silently ignores rmdirSync errors", () => {
		mockRmdirSync.mockImplementation(() => {
			throw new Error("ENOENT");
		});
		expect(() => releaseLock("/tmp/test.lock")).not.toThrow();
	});
});

describe("withFileLock", () => {
	it("acquires lock, executes fn, releases lock", () => {
		mockMkdirSync.mockReturnValue(undefined);
		mockRmdirSync.mockReturnValue(undefined);

		const result = withFileLock("/tmp/test.lock", () => "done");

		expect(result).toBe("done");
		expect(mockMkdirSync).toHaveBeenCalledWith("/tmp/test.lock.lock");
		expect(mockRmdirSync).toHaveBeenCalledWith("/tmp/test.lock.lock");
	});

	it("releases lock even when fn throws", () => {
		mockMkdirSync.mockReturnValue(undefined);

		expect(() =>
			withFileLock("/tmp/test.lock", () => {
				throw new Error("fn failed");
			}),
		).toThrow("fn failed");

		expect(mockRmdirSync).toHaveBeenCalledWith("/tmp/test.lock.lock");
	});
});
