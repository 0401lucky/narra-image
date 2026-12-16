"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

// 服务端和水合首帧使用 UTC，挂载后再按查看者的浏览器时区显示。
export function useLocalTime() {
  return useSyncExternalStore(subscribe, client, server);
}
