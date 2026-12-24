import { request } from './api';

export const signIn = body => request('/auth/login', { method: 'POST', body });
export const register = body => request('/auth/register', { method: 'POST', body });
export const accountBlocked = new Set(['ACCOUNT_DISABLED', 'ACCOUNT_PENDING_APPROVAL', 'ACCOUNT_REJECTED', 'ROLE_NOT_ASSIGNED']);
