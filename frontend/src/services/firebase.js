import { initializeApp, getApp, getApps } from 'firebase/app';
import {
	GoogleAuthProvider,
	browserLocalPersistence,
	createUserWithEmailAndPassword,
	getAuth,
	setPersistence,
	sendEmailVerification,
	sendPasswordResetEmail,
	signInWithEmailAndPassword,
	signInWithPopup,
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

const firebaseConfig = {
	apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
	authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
	projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
	storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
	messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
	appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
export const googleProvider = new GoogleAuthProvider();

setPersistence(auth, browserLocalPersistence).catch(() => {
	// Keep auth functional even if persistence cannot be set.
});

export const loginWithGoogle = () => signInWithPopup(auth, googleProvider);

export const loginWithEmail = (email, password) =>
	signInWithEmailAndPassword(auth, email, password);

export const resetPassword = (email) => sendPasswordResetEmail(auth, email);

export const signupWithEmail = async (email, password) => {
	const credential = await createUserWithEmailAndPassword(auth, email, password);
	// Best-effort: a failed verification email must not fail signup.
	// The user can resend it from Profile; nothing is blocked meanwhile.
	if (credential.user && !credential.user.emailVerified) {
		await sendEmailVerification(credential.user).catch(() => {});
	}
	return credential;
};
