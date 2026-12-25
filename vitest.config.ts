import path from "node:path";
import { defineConfig } from "vitest/config";
import { resolveAliases } from "../vitest.config.base";

const ROOT = path.resolve(__dirname, "../..");

export default defineConfig({
	resolve: {
		alias: {
			// tokens.ts 惰性绑定宿主 SDK 后，barrel 加载期不再需要宿主（不变量，
			// 回归：__tests__/tokens-lazy-host.test.ts）；本 alias 服务于预热 import()
			// 与测试对宿主函数的直接核对——经簇基座 resolveAliases 解析到簇根
			// _sdk-link（沿用其校验）
			...resolveAliases({ "@earendil-works/pi-coding-agent": true }),
			"pi-shared-utils": path.resolve(ROOT, "packages/pi-shared-utils/src/index"),
			"@pi-atelier/shared-utils": path.resolve(ROOT, "packages/pi-shared-utils/src/index"),
		},
	},
	test: {
		include: ["src/__tests__/**/*.test.ts"],
		environment: "node",
		testTimeout: 10000,
		fileParallelism: false,
		coverage: {
			provider: "v8",
			reporter: ["text", "html"],
			exclude: ["src/index.ts", "vitest.config.ts", "src/__tests__/**"],
		},
	},
});
