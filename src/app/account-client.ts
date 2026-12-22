export type Account = { id: string; email?: string; username?: string; phoneLastFour?: string; canPublish: boolean };
export type AccountStatus = { account: Account | null; phoneSignIn?: boolean; emailSignIn?: boolean; passwordSignIn?: boolean };
export type ProgressPoint = { roleId: string; lineId: string; completed: boolean };
export type PracticeProgress = ProgressPoint & { sceneId: string; updatedAt: string };

export class AccountRequestError extends Error {
  constructor(readonly status: number) { super('Account request failed'); }
}

async function request<T>(path: string, options: {
  method?: 'POST' | 'PUT'; body?: object; accountId?: string; signal?: AbortSignal;
} = {}): Promise<T> {
  const { method, body, accountId, signal } = options;
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(path, {
    method, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(accountId ? { 'X-Parrotbook-Account': accountId } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new AccountRequestError(response.status);
  return response.json() as Promise<T>;
}

export function readAccount(signal?: AbortSignal) {
  return request<AccountStatus>('/api/account', { signal });
}
export function signInWithPassword(username: string, password: string) {
  return request('/api/account/password', { method: 'POST', body: { username, password } });
}
export function registerWithPassword(username: string, password: string) {
  return request('/api/account/register', { method: 'POST', body: { username, password } });
}
type SignInAddress = { email: string } | { phone: string };
export function sendSignInCode(address: SignInAddress) {
  return request<{ challengeId?: string }>('/api/account/code', { method: 'POST', body: address });
}
export function signIn(address: SignInAddress, code: string, challengeId?: string) {
  return request('/api/account/sign-in', { method: 'POST', body: { ...address, code, challengeId } });
}
export function signOut(accountId: string) {
  return request('/api/account/sign-out', { method: 'POST', body: {}, accountId });
}
export function readNickname(accountId: string, signal: AbortSignal) {
  return request<{ nickname: string | null }>('/api/me/profile', { accountId, signal }).then(result => result.nickname);
}
export function putNickname(accountId: string, nickname: string | null) {
  return request<{ nickname: string | null }>('/api/me/profile', { method: 'PUT', accountId, body: { nickname } }).then(result => result.nickname);
}
export function readSavedScenes(accountId: string, signal: AbortSignal) {
  return request<{ sceneIds: string[] }>('/api/me/saved-scenes', { accountId, signal }).then(result => result.sceneIds);
}
export function putSavedScene(accountId: string, sceneId: string, saved: boolean) {
  return request<{ saved: boolean }>(`/api/me/saved-scenes/${encodeURIComponent(sceneId)}`, { method: 'PUT', accountId, body: { saved } });
}
export function readPracticeProgress(accountId: string, signal: AbortSignal) {
  return request<{ progress: PracticeProgress[] }>('/api/me/progress', { accountId, signal }).then(result => result.progress);
}
export function readSceneProgress(accountId: string, sceneId: string, signal: AbortSignal) {
  return request<{ progress: PracticeProgress | null }>(`/api/me/progress/${encodeURIComponent(sceneId)}`, { accountId, signal }).then(result => result.progress);
}
export function putSceneProgress(accountId: string, sceneId: string, point: ProgressPoint) {
  return request(`/api/me/progress/${encodeURIComponent(sceneId)}`, { method: 'PUT', accountId, body: point });
}
