"use client";

import { withAppBasePath } from "./app-url";

/** Browser-side service transport. UI code depends on domain operations, not API URLs. */
export async function serviceRequest(path: string, options: RequestInit = {}): Promise<Response> {
  return fetch(withAppBasePath(path), { cache: "no-store", ...options });
}

export const chatClientService = {
  list: () => serviceRequest("/bridge/api.v1/chats"),
  listPage: (limit: number, offset: number) => serviceRequest(`/bridge/api.v1/chats?limit=${limit}&offset=${offset}`),
  listApps: () => serviceRequest("/bridge/api.v1/applications"),
  get: (chatId: string) => serviceRequest("/bridge/api.v1/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chatId }) }),
  remove: (chatId: string) => serviceRequest(`/bridge/api.v1/chats?id=${encodeURIComponent(chatId)}`, { method: "DELETE" }),
  update: (input: { id: string; title: string }) => serviceRequest("/bridge/api.v1/chats", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }),
  removeAll: () => serviceRequest("/bridge/api.v1/chats?all=true", { method: "DELETE" }),
  send: (messages: Array<{ role: "user" | "assistant"; content: string }>, chatId?: string, retryPending = false, mode?: string, applicationIds?: string[]) => serviceRequest("/bridge/api.v1/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages, chatId, retryPending, mode, applicationIds }) }),
};

export const resolveClientService = {
  start: (input: { title: string; purpose: string; instructions: string }) => serviceRequest("/bridge/api.v1/resolve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }),
  get: () => serviceRequest("/bridge/api.v1/resolve"),
  update: (input: { objectiveId: string; title?: string; purpose?: string; instructions?: string; status?: string }) => serviceRequest("/bridge/api.v1/resolve", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }),
  send: (input: { objectiveId: string; content: string }) => serviceRequest("/bridge/api.v1/resolve", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }),
};

export const keyClientService = {
  list: () => serviceRequest("/bridge/api.v1/manage/keys"),
  create: (data: unknown) => serviceRequest("/bridge/api.v1/manage/keys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  remove: (id: string) => serviceRequest(`/bridge/api.v1/manage/keys?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
};

export const apiTokenClientService = {
  list: () => serviceRequest("/bridge/api.v1/manage/api-keys"),
  create: (expiresInDays: number) => serviceRequest("/bridge/api.v1/manage/api-keys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expiresInDays }) }),
  remove: (id: string) => serviceRequest(`/bridge/api.v1/manage/api-keys?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
};

