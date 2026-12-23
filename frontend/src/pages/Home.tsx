import React, { useEffect, useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { collection, query, where, getDocs, orderBy } from "firebase/firestore";
import { User } from "firebase/auth";
import { motion } from "framer-motion";
import {
  QrCode,
  FileText,
  Calendar,
  MapPin,
  Clock,
  ChevronRight,
  ArrowRight,
  CheckCircle2,
  Zap,
} from "lucide-react";
import { db } from "../services/firebase";
import { useAuth } from "../contexts/AuthContext";
import Screen from "../components/Screen";
import { useCountdown } from "../hooks/useCountdown";
import relaxingImg from "../assets/relaxing.webp";
import studyImg from "../assets/study.png";

// ---------- Types ----------
interface ExamRecord {
  id: string;
  exam_title?: string;
  exam_date?: string;
  reporting_time?: string;
  safe_departure_time?: string;
  center_name?: string;
  center?: string;
  upload_timestamp?: string;
}

// ---------- Helpers ----------
function getCenterName(exam: ExamRecord): string {
  if (exam.center_name && exam.center_name.trim().length > 0) return exam.center_name.trim();
  if (exam.center && typeof exam.center === "string") {
    const parts = exam.center.split(",");
    if (parts.length > 0) return parts[0].trim();
    return exam.center.trim();
  }
  return "Exam Centre";
}

function isExamCompleted(dateIso: string): boolean {
  if (!dateIso) return false;
  const examDate = new Date(dateIso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  examDate.setHours(0, 0, 0, 0);
  return examDate < today;
}

function daysUntil(dateIso: string): number {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const target = new Date(dateIso);
  target.setHours(0, 0, 0, 0);
  const diff = Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(0, diff);
}

function formatDate(dateIso: string) {
  if (!dateIso) return "";
  return new Date(dateIso).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function getRelativeTimeLabel(dateIso: string): string {
  if (!dateIso) return "UPCOMING";
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const target = new Date(dateIso);
  target.setHours(0, 0, 0, 0);

  const diffDays = Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return "TODAY";
  if (diffDays === 1) return "TOMORROW";
  if (diffDays <= 7) return "THIS WEEK";
  if (diffDays <= 14) return "NEXT WEEK";

  return target.toLocaleDateString("en-US", { month: "long", year: "numeric" }).toUpperCase();
}

function getTimeBasedGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

// ---------- Component ----------
const Home: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [exams, setExams] = useState<ExamRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const greeting = getTimeBasedGreeting();

  useEffect(() => {
    if (!user) return;
    const uid = (user as User).uid;

    const fetchExams = async () => {
      try {
        const q = query(
          collection(db, "exams"),
          where("userId", "==", uid),
          orderBy("exam_date", "asc")
        );
        const snapshot = await getDocs(q);
        const examList: ExamRecord[] = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data(),
        }));
        setExams(examList);
      } catch (err) {
        console.error("Failed to load exams:", err);
      } finally {
        setLoading(false);
      }
    };
    fetchExams();
  }, [user]);

  // Chronologically sorted upcoming exams
  const upcoming = useMemo(() => {
    return exams
      .filter((e) => e.exam_date && !isExamCompleted(e.exam_date))
      .sort((a, b) => new Date(a.exam_date!).getTime() - new Date(b.exam_date!).getTime());
  }, [exams]);

  // Completed exams
  const completed = useMemo(() => {
    return exams
      .filter((e) => e.exam_date && isExamCompleted(e.exam_date))
      .sort((a, b) => new Date(b.exam_date!).getTime() - new Date(a.exam_date!).getTime());
  }, [exams]);

  // NEXT EXAM (Single top upcoming exam ONLY)
  const nextExam = upcoming[0];

  // OTHER EXAMS (Excludes nextExam to ensure ZERO DUPLICATES anywhere!)
  const otherUpcoming = useMemo(() => {
    if (!nextExam) return [];
    return upcoming.filter((e) => e.id !== nextExam.id);
  }, [upcoming, nextExam]);

  // Group remaining exams by relative time label
  const groupedOtherExams = useMemo(() => {
    const map = new Map<string, ExamRecord[]>();
    otherUpcoming.forEach((exam) => {
      const label = getRelativeTimeLabel(exam.exam_date!);
      if (!map.has(label)) map.set(label, []);
      map.get(label)!.push(exam);
    });
    return map;
  }, [otherUpcoming]);

  // Live countdown for Next Exam Hero
  const urgentCountdown = useCountdown(
    nextExam?.exam_date,
    nextExam?.safe_departure_time || nextExam?.reporting_time
  );

  const userName = (user as User)?.displayName || (user as User)?.email || "User";
  const firstName = userName.split(" ")[0];
  const initials = userName
    .split(" ")
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  if (loading) {
    return (
      <Screen withNav>
        <div className="flex justify-center mt-16">
          <div className="animate-spin h-10 w-10 border-4 border-blue-500/30 border-t-blue-600 rounded-full" />
        </div>
      </Screen>
    );
  }

  // ---------- 1. No exams at all (First-time User) ----------
  if (exams.length === 0) {
    return (
      <Screen withNav>
        {/* Header */}
        <div className="flex items-start justify-between gap-3 mb-5">
          <div className="flex-1 min-w-0">
            <h1 className="font-display font-extrabold text-xl sm:text-2xl text-text-primary tracking-tight leading-snug">
              {greeting}, {firstName}
            </h1>
            <p className="text-muted text-xs mt-1 font-medium">
              Your exam schedule is ready to be created.
            </p>
          </div>
          <div className="study-avatar h-10 w-10 sm:h-11 sm:w-11 rounded-2xl font-display font-bold text-xs">
            {initials}
          </div>
        </div>

        {/* Hero Card */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          className="card study-panel study-panel--navy p-6 text-center mb-5 rounded-3xl"
        >
          <img
            src={studyImg}
            alt="Student studying"
            className="w-48 h-36 mx-auto object-contain mb-3"
          />
          <h2 className="font-display font-extrabold text-lg text-text-primary mb-1">
            Your exam companion is ready
          </h2>
          <p className="text-muted text-xs leading-relaxed max-w-xs mx-auto">
            Scan your first admit card and we’ll automatically build your complete exam schedule.
          </p>
        </motion.div>

        {/* Quick Actions */}
        <div className="grid grid-cols-2 gap-3.5 mb-6">
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => navigate("/upload")}
            className="card study-panel study-panel--sky p-4 text-left rounded-3xl transition-all group flex flex-col justify-between"
          >
            <div className="study-icon study-icon--sky mb-3 group-hover:scale-110 transition-transform">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display font-bold text-sm text-text-primary">Scan Admit Card</p>
            </div>
          </motion.button>

          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => navigate("/upload")}
            className="card study-panel study-panel--blue p-4 text-left rounded-3xl transition-all group flex flex-col justify-between"
          >
            <div className="study-icon study-icon--blue mb-3 group-hover:scale-110 transition-transform">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display font-bold text-sm text-text-primary">Upload Date Sheet</p>
            </div>
          </motion.button>
        </div>

        <p className="text-center text-xs text-muted mt-8 font-medium">
          Helping students stay exam-ready.
        </p>
      </Screen>
    );
  }

  // ---------- 2. Exams exist, but no upcoming exams ----------
  if (upcoming.length === 0) {
    return (
      <Screen withNav>
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-display font-extrabold text-2xl text-text-primary tracking-tight">
              {greeting}, {firstName}
            </h1>
            <p className="text-muted text-xs mt-1 font-medium">
              You're all caught up! No upcoming exams.
            </p>
          </div>
          <div className="study-avatar h-11 w-11 rounded-2xl font-display font-bold text-xs">
            {initials}
          </div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          className="card study-panel study-panel--pale p-6 text-center mb-5 rounded-3xl"
        >
          <img
            src={relaxingImg}
            alt="Student relaxing"
            className="w-40 h-40 mx-auto mb-3 object-contain"
          />
          <h2 className="font-display font-extrabold text-lg text-text-primary mb-1">
            All caught up!
          </h2>
          <p className="text-muted text-xs leading-relaxed max-w-xs mx-auto">
            Take a break. We'll notify you when a new exam is scheduled.
          </p>
        </motion.div>

        {/* Quick Actions */}
        <div className="grid grid-cols-2 gap-3.5 mb-6">
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => navigate("/upload")}
            className="card study-panel study-panel--sky p-4 text-left rounded-3xl transition-all group flex flex-col justify-between"
          >
            <div className="study-icon study-icon--sky mb-3 group-hover:scale-110 transition-transform">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display font-bold text-sm text-text-primary">Scan Admit Card</p>
            </div>
          </motion.button>

          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => navigate("/upload")}
            className="card study-panel study-panel--blue p-4 text-left rounded-3xl transition-all group flex flex-col justify-between"
          >
            <div className="study-icon study-icon--blue mb-3 group-hover:scale-110 transition-transform">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display font-bold text-sm text-text-primary">Upload Date Sheet</p>
            </div>
          </motion.button>
        </div>

        {completed.length > 0 && (
          <div className="mb-6">
            <p className="text-xs font-bold text-muted uppercase tracking-wider mb-3">
              Recently Completed
            </p>
            <div className="space-y-2.5">
              {completed.slice(0, 3).map((exam) => (
                <button
                  key={exam.id}
                  onClick={() => navigate(`/exam/${exam.id}`)}
                  className="w-full text-left card bg-surface border border-stroke p-3.5 rounded-2xl hover:border-blue-500/40 transition-all flex items-center justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-sm text-text-primary truncate">
                      {exam.exam_title || "Exam"}
                    </p>
                    <p className="text-muted text-xs font-medium">
                      {exam.exam_date ? formatDate(exam.exam_date) : ""}
                    </p>
                  </div>
                  <span className="text-[11px] font-bold text-electric bg-electric/10 px-3 py-1 rounded-full border border-electric/20 shrink-0">
                    Completed
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </Screen>
    );
  }

  // ---------- 3. Upcoming Exams Exist ----------
  const daysUntilNext = daysUntil(nextExam.exam_date!);
  const relativeNextTag =
    daysUntilNext === 0
      ? "TODAY"
      : daysUntilNext === 1
      ? "TOMORROW"
      : getRelativeTimeLabel(nextExam.exam_date!);

  return (
    <Screen withNav>
      {/* Header */}
      <div className="flex items-start justify-between gap-3 mb-6">
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-electric mb-1">
            Your study space
          </p>
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-text-primary tracking-tight leading-snug">
            {greeting}, {firstName}
          </h1>
          <p className="text-muted text-sm mt-1">
            {upcoming.length} upcoming {upcoming.length === 1 ? "exam" : "exams"}
          </p>
        </div>
        <div className="study-avatar h-11 w-11 rounded-2xl font-display font-bold text-xs">
          {initials}
        </div>
      </div>

      <section className="exam-rings mb-6" aria-label={`${daysUntilNext} days until your next exam`}>
        <div className="exam-rings__art" aria-hidden="true">
          <svg viewBox="0 0 116 116" className="exam-rings__svg">
            <circle className="exam-rings__track" cx="58" cy="58" r="50" />
            <circle className="exam-rings__lime" cx="58" cy="58" r="50" strokeDasharray="314" strokeDashoffset={314 * (1 - Math.max(.08, Math.min(1, daysUntilNext / 30)))} />
            <circle className="exam-rings__track exam-rings__track--inner" cx="58" cy="58" r="39" />
            <circle className="exam-rings__coral" cx="58" cy="58" r="39" strokeDasharray="245" strokeDashoffset="64" />
            <circle className="exam-rings__track exam-rings__track--core" cx="58" cy="58" r="28" />
            <circle className="exam-rings__cyan" cx="58" cy="58" r="28" strokeDasharray="176" strokeDashoffset="42" />
          </svg>
          <div className="exam-rings__center"><strong>{daysUntilNext}</strong><span>DAYS</span></div>
        </div>
        <div className="exam-rings__copy">
          <p className="exam-rings__eyebrow">NEXT UP · {relativeNextTag}</p>
          <h2>Make the day feel simple.</h2>
          <p>Your admit card, departure and arrival plan, all in one place.</p>
          <div className="exam-rings__legend">
            <span><i className="is-lime" />Exam date</span><span><i className="is-coral" />Reporting</span><span><i className="is-cyan" />Departure</span>
          </div>
        </div>
      </section>

      {/* Next exam */}
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        className="home-next-card relative overflow-hidden card study-panel study-panel--blue p-5 sm:p-6 mb-6 rounded-3xl"
      >
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-3 mb-3">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold text-electric bg-white/70 dark:bg-white/10 px-3 py-1.5 rounded-full tracking-wider">
              <Zap className="w-3 h-3 fill-current" />
              {relativeNextTag}
            </span>
            <span className="text-xs text-muted font-bold">
              {formatDate(nextExam.exam_date!)}
            </span>
          </div>
          <h2 className="font-display font-extrabold text-xl sm:text-2xl text-text-primary leading-tight mb-4">
            {nextExam.exam_title || "Upcoming Exam"}
          </h2>

          <div className="flex items-center gap-2 flex-wrap mb-5">
            {nextExam.reporting_time && (
              <div className="inline-flex items-center gap-2 text-xs text-text-primary font-semibold bg-white/75 dark:bg-white/10 px-3 py-2 rounded-xl">
                <Clock className="h-4 w-4 text-electric shrink-0" />
                <span>Reports {nextExam.reporting_time}</span>
              </div>
            )}

            <div className="inline-flex items-center gap-2 text-xs text-text-primary font-medium bg-white/75 dark:bg-white/10 px-3 py-2 rounded-xl truncate max-w-full">
              <MapPin className="h-4 w-4 text-accent shrink-0" />
              <span className="truncate">{getCenterName(nextExam)}</span>
            </div>
          </div>

          <motion.button
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => navigate(`/exam/${nextExam.id}`)}
            className="btn-primary w-full !px-5 !py-3 flex items-center justify-between text-sm"
          >
            <span>View exam plan</span>
            <span className="h-8 w-8 rounded-full bg-white/20 flex items-center justify-center shrink-0">
              <ArrowRight className="h-4 w-4 text-white" />
            </span>
          </motion.button>
        </div>

        {urgentCountdown && (
          <div className="countdown-card study-panel--navy">
            <div className="flex items-center gap-2 text-navy mb-3">
              <Clock className="h-4 w-4" />
              <p className="text-[10px] font-extrabold uppercase tracking-[0.16em]">
                Departure countdown
              </p>
            </div>
            <p className="countdown-card__value">{urgentCountdown}</p>
            <div className="mt-4 flex items-center gap-2 text-xs text-muted">
              <span className="h-2 w-2 rounded-full bg-accent" />
              Leave by {nextExam.safe_departure_time || nextExam.reporting_time}
            </div>
          </div>
        )}
      </motion.div>

      {/* 3. QUICK ACTIONS (EverSync Style 2-Column Action Cards) */}
      <div className="mb-6">
        <p className="text-xs font-extrabold text-muted uppercase tracking-wider mb-3">
          Quick Actions
        </p>
        <div className="grid grid-cols-2 gap-3.5">
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => navigate("/upload")}
            className="card study-panel study-panel--sky p-4 text-left rounded-3xl transition-all group flex flex-col justify-between cursor-pointer"
          >
            <div className="study-icon study-icon--sky mb-3 group-hover:scale-110 transition-transform">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display font-bold text-sm text-text-primary">Scan Admit Card</p>
            </div>
          </motion.button>

          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => navigate("/upload")}
            className="card study-panel study-panel--blue p-4 text-left rounded-3xl transition-all group flex flex-col justify-between cursor-pointer"
          >
            <div className="study-icon study-icon--blue mb-3 group-hover:scale-110 transition-transform">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <p className="font-display font-bold text-sm text-text-primary">Upload Date Sheet</p>
            </div>
          </motion.button>
        </div>
      </div>

      {otherUpcoming.length > 0 && (
        <div className="mb-6">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-extrabold text-muted uppercase tracking-wider">
              More exams
            </p>
            <span className="text-xs text-muted font-bold bg-surface border border-stroke px-2.5 py-0.5 rounded-full">
              {otherUpcoming.length}
            </span>
          </div>
          <div className="space-y-4">
            {Array.from(groupedOtherExams.entries()).map(([label, examGroup]) => (
              <div key={label} className="space-y-2.5">
                <p className="text-[11px] font-extrabold text-blue-600 dark:text-blue-400 uppercase tracking-widest px-1">
                  {label}
                </p>
                <div className="space-y-2.5">
                  {examGroup.map((exam) => (
                    <motion.button
                      key={exam.id}
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.99 }}
                      onClick={() => navigate(`/exam/${exam.id}`)}
                      className="w-full text-left card study-panel study-panel--navy p-4 rounded-3xl hover:border-blue-500/40 transition-all flex items-center justify-between group cursor-pointer"
                    >
                      <div className="flex items-center gap-3.5 min-w-0 flex-1 pr-2">
                        <div className="study-icon study-icon--navy">
                          <Calendar className="w-5 h-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="font-display font-bold text-sm text-text-primary truncate">
                            {exam.exam_title || "Upcoming Exam"}
                          </p>
                          <div className="flex items-center gap-2.5 text-xs text-muted mt-0.5 font-medium">
                            {exam.exam_date && <span>{formatDate(exam.exam_date)}</span>}
                            {exam.reporting_time && (
                              <span className="flex items-center gap-1">
                                <Clock className="w-3 h-3 text-blue-500" />
                                {exam.reporting_time}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-muted truncate mt-0.5 flex items-center gap-1 font-medium">
                            <MapPin className="w-3 h-3 text-accent shrink-0" />
                            <span className="truncate">{getCenterName(exam)}</span>
                          </p>
                        </div>
                      </div>
                      <div className="h-8 w-8 rounded-full bg-stroke/30 dark:bg-white/10 flex items-center justify-center group-hover:bg-accent group-hover:text-white transition-all shrink-0">
                        <ChevronRight className="h-4 w-4" />
                      </div>
                    </motion.button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. RECENTLY COMPLETED EXAMS */}
      {completed.length > 0 && (
        <div className="mb-6">
          <p className="text-xs font-extrabold text-muted uppercase tracking-wider mb-2.5">
            Recently Completed
          </p>
          <div className="space-y-2">
            {completed.slice(0, 3).map((exam) => (
              <button
                key={exam.id}
                onClick={() => navigate(`/exam/${exam.id}`)}
                className="w-full text-left card study-panel study-panel--pale p-3.5 rounded-2xl hover:border-blue-500/40 transition-all flex items-center justify-between cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1 pr-2">
                  <CheckCircle2 className="w-4 h-4 text-electric shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-xs text-text-primary truncate">
                      {exam.exam_title || "Completed Exam"}
                    </p>
                    <p className="text-muted text-[11px] font-medium">
                      {exam.exam_date ? formatDate(exam.exam_date) : ""}
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-extrabold text-electric bg-electric/10 px-2.5 py-0.5 rounded-full border border-electric/20 shrink-0">
                  Completed
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Screen>
  );
};

export default Home;
