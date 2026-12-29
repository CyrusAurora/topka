import { defineConfig } from "@tarojs/cli";

// Taro 4 + Vite runner. TOPKA_API_BASE is baked in at build time (empty = same
// origin, the H5 default); the mini-program build needs the site's HTTPS origin,
// e.g. TOPKA_API_BASE=https://your-domain npm run build:weapp.
export default defineConfig(async (merge) => {
  const baseConfig = {
    projectName: "topka-miniapp",
    date: "2026-12-29",
    designWidth: 750,
    deviceRatio: {
      640: 2.34 / 2,
      750: 1,
      828: 1.81 / 2,
      375: 2 / 1,
    },
    sourceRoot: "src",
    outputRoot: process.env.TARO_ENV === "h5" ? "dist-h5" : "dist",
    framework: "react",
    compiler: "vite" as const,
    plugins: ["@tarojs/plugin-framework-react"],
    defineConstants: {
      TOPKA_API_BASE: JSON.stringify(process.env.TOPKA_API_BASE ?? ""),
    },
    copy: { patterns: [], options: {} },
    mini: {},
    h5: {
      publicPath: "./",
      staticDirectory: "static",
      router: { mode: "hash" },
    },
  };
  return merge({}, baseConfig);
});
