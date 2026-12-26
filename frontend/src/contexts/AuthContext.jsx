/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
	auth,
	loginWithEmail,
	loginWithGoogle,
	resetPassword,
	signupWithEmail,
} from '../services/firebase';
import {
	updateProfile,
	onAuthStateChanged,
	signOut,
} from 'firebase/auth';
import {
	hasNotificationConsent,
	registerPushToken,
	unregisterPushToken,
} from '../services/messaging';
import { clearUserCaches, syncCacheOwner } from '../services/userCache';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
	const [user, setUser] = useState(null);
	const [loading, setLoading] = useState(true);


	useEffect(() => {
		const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
			// Clear the previous account's on-device caches first if the
			// signed-in account changed without an explicit logout.
			if (currentUser) syncCacheOwner(currentUser.uid);
			setUser(currentUser);
			setLoading(false);
			if (currentUser && hasNotificationConsent()) {
				registerPushToken(currentUser);
			}
		});

		return unsubscribe;
	}, []);

	const value = useMemo(
		() => ({
			user,
			loading,
			loginWithGoogle: async () => {
				return loginWithGoogle();
			},
			loginWithEmail,
			resetPassword,
			signupWithEmail: async (name, email, password) => {
				const credential = await signupWithEmail(email, password);
				if (credential?.user && name) {
					await updateProfile(credential.user, { displayName: name });
				}
				return credential;
			},
			logout: async () => {
				try {
					await unregisterPushToken(user);
					await signOut(auth);
				} finally {
					// Origin, location permission, centre/route caches,
					// avatar cache and notification consent must not
					// leak to the next account on this device.
					clearUserCaches();
				}
			},
		}),
		[user, loading]
	);

	return (
		<AuthContext.Provider value={value}>
			{children}
		</AuthContext.Provider>
	);
}

export function useAuth() {
	const context = useContext(AuthContext);
	if (!context) {
		throw new Error('useAuth must be used within an AuthProvider');
	}
	return context;
}
