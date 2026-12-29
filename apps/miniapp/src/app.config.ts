export default defineAppConfig({
  pages: [
    "pages/today/index",
    "pages/archive/index",
    "pages/issue/index",
    "pages/projects/index",
    "pages/me/index",
  ],
  window: {
    backgroundTextStyle: "light",
    navigationBarBackgroundColor: "#faf7f1",
    navigationBarTitleText: "Topka",
    navigationBarTextStyle: "black",
    backgroundColor: "#faf7f1",
  },
  tabBar: {
    color: "#8a7f72",
    selectedColor: "#a33327",
    backgroundColor: "#fffdf8",
    borderStyle: "white",
    list: [
      { pagePath: "pages/today/index", text: "今日" },
      { pagePath: "pages/archive/index", text: "往期" },
      { pagePath: "pages/projects/index", text: "项目" },
      { pagePath: "pages/me/index", text: "我的" },
    ],
  },
});
