import axios from 'axios';

import { auth } from './firebase';

export const SESSION_EXPIRED_MESSAGE = 'Your session expired — sign in again';
export const RATE_LIMIT_MESSAGE = 'Too many requests — wait a moment and try again.';

const apiInstance = axios.create({
	baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000',
	timeout: 15000,
	headers: {
		'Content-Type': 'application/json',
		Accept: 'application/json',
	},
});

// Every backend call (upload, confirm) is authenticated: fetch a fresh
// Firebase ID token per request and fail closed with a plain message
// instead of ever sending an unauthenticated request.
apiInstance.interceptors.request.use(async (config) => {
	const user = auth.currentUser;
	if (!user) {
		const error = new Error(SESSION_EXPIRED_MESSAGE);
		error.status = 401;
		error.userMessage = SESSION_EXPIRED_MESSAGE;
		throw error;
	}
	let token;
	try {
		token = await user.getIdToken();
	} catch (cause) {
		const error = new Error(SESSION_EXPIRED_MESSAGE, { cause });
		error.status = 401;
		error.userMessage = SESSION_EXPIRED_MESSAGE;
		throw error;
	}
	config.headers = config.headers || {};
	if (typeof config.headers.set === 'function') {
		config.headers.set('Authorization', `Bearer ${token}`);
	} else {
		config.headers.Authorization = `Bearer ${token}`;
	}
	return config;
});

// Surface plain, user-facing messages for auth/rate-limit failures so
// pages that render error.message never show raw axios/backend text.
apiInstance.interceptors.response.use(
	(response) => response,
	(error) => {
		const status = error?.response?.status;
		const detail = error?.response?.data?.detail;
		let userMessage = null;
		if (status === 401 || status === 403) {
			userMessage = SESSION_EXPIRED_MESSAGE;
		} else if (status === 429) {
			userMessage = RATE_LIMIT_MESSAGE;
		} else if (typeof detail === 'string' && detail.trim()) {
			userMessage = detail;
		}
		if (userMessage) {
			error.userMessage = userMessage;
			error.message = userMessage;
		}
		if (status) error.status = status;
		// Log status only — the error object carries the Authorization header.
		console.error('API request failed:', status || error?.code || 'network error');
		return Promise.reject(error);
	}
);

export default apiInstance;
