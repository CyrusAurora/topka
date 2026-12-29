/// <reference types="@tarojs/taro" />

declare const TOPKA_API_BASE: string;

declare module "*.scss" {
  const content: Record<string, string>;
  export default content;
}

declare module "*.png" {
  const src: string;
  export default src;
}
