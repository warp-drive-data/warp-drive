/**
 * The client side of the DX comparison. Every shape issues the same requests through these helpers, so the
 * tests differ only in how they start a program.
 */
import { Fetch, RequestManager } from '@warp-drive/core';
import { MockServerHandler } from '@warp-drive/holodeck';
import { buildBaseURL } from '@warp-drive/utilities';

export interface UserResource {
  type: string;
  id: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, { data?: unknown; links?: unknown }>;
}

export interface UserDocument {
  data: UserResource;
}

export type RequestError = Error & { status?: number };

export function setupManager(context: object): RequestManager {
  return new RequestManager().use([new MockServerHandler(context), Fetch]);
}

export function urlFor(resourcePath: string): string {
  return buildBaseURL({ resourcePath });
}

export async function getUser(manager: RequestManager, id: string): Promise<UserResource> {
  const { content } = await manager.request<UserDocument>({ url: urlFor(`api/user/${id}`), method: 'GET' });
  return content.data;
}

export async function patchUser(manager: RequestManager, id: string, body: string): Promise<UserResource> {
  const { content } = await manager.request<UserDocument>({ url: urlFor(`api/user/${id}`), method: 'PATCH', body });
  return content.data;
}

export async function createUser(manager: RequestManager, attributes: Record<string, string>): Promise<UserResource> {
  const body = JSON.stringify({ data: { type: 'user', attributes } });
  const { content } = await manager.request<UserDocument>({ url: urlFor('api/user'), method: 'POST', body });
  return content.data;
}

export async function failureOf(promise: Promise<unknown>): Promise<RequestError | null> {
  try {
    await promise;
    return null;
  } catch (e) {
    return e as RequestError;
  }
}
