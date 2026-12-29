import {
	createContext,
	Suspense,
	lazy,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
} from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { hasSeenOnboarding } from './utils/entryFlow';

import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { QuoteLoader } from './components/QuoteLoader';
import './styles/brand-screens.css';

const Splash = lazy(() => import('./pages/Splash'));
const Onboarding = lazy(() => import('./pages/Onboarding'));
const Login = lazy(() => import('./pages/Login'));
const Permissions = lazy(() => import('./pages/Permissions'));
const Dashboard = lazy(() => import('./pages/Home'));
const Upload = lazy(() => import('./pages/Upload'));
const Confirm = lazy(() => import('./pages/Confirm'));
const Success = lazy(() => import('./pages/Success'));
const ExamDetail = lazy(() => import('./pages/ExamDetail'));
const History = lazy(() => import('./pages/History'));
const Calendar = lazy(() => import('./pages/Calendar'));
const DateSheet = lazy(() => import('./pages/DateSheet'));
const Profile = lazy(() => import('./pages/Profile'));
const Notifications = lazy(() => import('./pages/Notifications'));
const NotificationSettings = lazy(() => import('./pages/NotificationSettings'));
const Privacy = lazy(() => import('./pages/Legal').then((m) => ({ default: m.PrivacyPage })));
const Terms = lazy(() => import('./pages/Legal').then((m) => ({ default: m.TermsPage })));

/* Minimum-display gate for the full-screen quote loader: once shown it
   stays for at least 3 seconds, and until loading actually finishes.
   Data fetching underneath is never delayed — only the visual. */
const MIN_LOADING_MS = 3000;
const LoadingGateContext = createContext(null);

function LoadingGateProvider({ children }) {
	const [visible, setVisible] = useState(false);
	const activeLoaders = useRef(0);
	const deadline = useRef(0);
	const timer = useRef(null);

	const scheduleHide = useCallback(() => {
		if (timer.current) window.clearTimeout(timer.current);
		const remaining = deadline.current - Date.now();
		const wait = remaining > 0 ? remaining : 250;
		timer.current = window.setTimeout(() => {
			if (activeLoaders.current > 0) {
				scheduleHide();
			} else {
				setVisible(false);
			}
		}, wait);
	}, []);

	const register = useCallback(() => {
		if (activeLoaders.current === 0) {
			deadline.current = Date.now() + MIN_LOADING_MS;
		}
		activeLoaders.current += 1;
		setVisible(true);
		scheduleHide();
		return () => {
			activeLoaders.current = Math.max(0, activeLoaders.current - 1);
			scheduleHide();
		};
	}, [scheduleHide]);

	useEffect(() => () => {
		if (timer.current) window.clearTimeout(timer.current);
	}, []);

	return (
		<LoadingGateContext.Provider value={register}>
			{children}
			{visible && (
				<div className="examora-loading-gate" aria-hidden="true">
					<QuoteLoader message="Loading Examora" fullScreen />
				</div>
			)}
		</LoadingGateContext.Provider>
	);
}

function LoadingScreen() {
	const register = useContext(LoadingGateContext);
	useEffect(() => {
		if (!register) return undefined;
		return register();
	}, [register]);
	return <QuoteLoader message="Loading Examora" fullScreen />;
}

function NotFound() {
	return (
		<main style={{minHeight:"100dvh",background:"#ffffff",display:"grid",placeItems:"center",padding:"24px",fontFamily:"'Plus Jakarta Sans',sans-serif"}}>
			<div style={{textAlign:"center",maxWidth:"360px"}}>
				<div aria-hidden="true" style={{width:"84px",height:"84px",margin:"0 auto 22px",borderRadius:"50%",background:"#e9e9fb",display:"grid",placeItems:"center",fontSize:"30px",fontWeight:500}}>404</div>
				<h1 style={{margin:0,fontSize:"34px",lineHeight:1.15,letterSpacing:"-0.03em",fontWeight:400}}>Page <strong style={{fontWeight:700}}>not found</strong></h1>
				<p style={{margin:"12px 0 26px",color:"#8b8b93",fontSize:"15px",lineHeight:1.55}}>The page you&apos;re looking for doesn&apos;t exist.</p>
				<a href="/home" style={{display:"inline-flex",alignItems:"center",justifyContent:"center",minHeight:"54px",padding:"14px 30px",borderRadius:"999px",background:"#111114",color:"#ffffff",fontWeight:600,textDecoration:"none"}}>Go to Home</a>
			</div>
		</main>
	);
}

function LegacyExamRedirect() {
	const { id } = useParams();
	return <Navigate to={`/exams/${id}`} replace />;
}

function PrivateRoute() {
	const { user, loading } = useAuth();
	const location = useLocation();

	if (loading) {
		return <LoadingScreen />;
	}

	if (!user) {
		// Remember where they were headed; Login returns there after
		// sign-in. First-time signed-out visitors see onboarding once.
		const from = `${location.pathname}${location.search}${location.hash}`;
		return (
			<Navigate
				to={hasSeenOnboarding() ? '/login' : '/onboarding'}
				replace
				state={{ from }}
			/>
		);
	}

	return <Outlet />;
}

function AppRoutes() {
	return (
		<LoadingGateProvider>
			<Suspense fallback={<LoadingScreen />}>
				<Routes>
					<Route path="/" element={<Splash />} />
					<Route path="/onboarding" element={<Onboarding />} />
					<Route path="/login" element={<Login />} />
					<Route path="/privacy" element={<Privacy />} />
					<Route path="/terms" element={<Terms />} />

					<Route element={<PrivateRoute />}>
						<Route path="/permissions" element={<Permissions />} />
					</Route>

					<Route element={<PrivateRoute />}>
						<Route path="/home" element={<Dashboard />} />
						<Route path="/upload" element={<Upload />} />
						<Route path="/confirm/:id" element={<Confirm />} />
						<Route path="/success/:id" element={<Success />} />
						<Route path="/exams/:id" element={<ExamDetail />} />
						<Route path="/exams" element={<History />} />
						<Route path="/calendar" element={<Calendar />} />
						<Route path="/date-sheet" element={<DateSheet />} />
						<Route path="/profile" element={<Profile />} />
						<Route path="/notifications" element={<Notifications />} />
						<Route path="/settings/notifications" element={<NotificationSettings />} />
						<Route path="/notifications/settings" element={<Navigate to="/settings/notifications" replace />} />
					</Route>

					<Route path="/dashboard" element={<Navigate to="/home" replace />} />
					<Route path="/history" element={<Navigate to="/exams" replace />} />
					<Route path="/exam/:id" element={<LegacyExamRedirect />} />
					<Route path="*" element={<NotFound />} />
				</Routes>
			</Suspense>
		</LoadingGateProvider>
	);
}

export default function App() {
	return (
		<ThemeProvider>
			<AuthProvider>
				<AppRoutes />
			</AuthProvider>
		</ThemeProvider>
	);
}
