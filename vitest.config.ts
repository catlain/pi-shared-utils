import path from "node:path";
import { defineConfig } from "vitest/config";
import { resolveAliases } from "../vitest.config.base";

const ROOT = path.resolve(__dirname, "../..");

export default defineConfig({
	resolve: {
		alias: {
			// §0（context-panel-request-basis-estimator D9）：tokens.ts 转调宿主后
			// barrel 首次携带宿主运行时导入，测试加载期需可解析宿主包——
			// 经簇基座 resolveAliases 解析到簇根 _sdk-link（沿用其校验）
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
